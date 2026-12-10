import logging
import subprocess
import time
from pathlib import Path

import pikepdf
from PIL import Image

logger = logging.getLogger(__name__)

# Medical safety floors
MIN_MEDICAL_DPI = 150
ABSOLUTE_FLOOR_DPI = 80

TIER_CONFIGS = {
    0: {
        "dpi": 300,
        "quality": 85,
        "subsampling": 0,
        "grayscale": False,
    },  # subsampling 0 is 4:4:4
    1: {"dpi": 200, "quality": 72, "subsampling": 0, "grayscale": False},
    2: {
        "dpi": 150,
        "quality": 58,
        "subsampling": 2,
        "grayscale": False,
    },  # subsampling 2 is 4:2:0
    3: {"dpi": 150, "quality": 45, "subsampling": 2, "grayscale": True},
    4: {"dpi": 120, "quality": 32, "subsampling": 2, "grayscale": True},
    5: {"dpi": 100, "quality": 25, "subsampling": 2, "grayscale": True},
    # Tier 6: aggressive fallback (80 DPI). Allowed by absolute floor change above.
    6: {"dpi": 80, "quality": 18, "subsampling": 2, "grayscale": True},
}

def get_page_dimensions(pdf_path: Path):
    """Get dimensions (points) for each page using pikepdf."""
    dims = []
    with pikepdf.open(pdf_path) as pdf:
        for page in pdf.pages:
            # MediaBox is [x, y, width, height]
            box = page.mediabox
            width_pts = float(box[2] - box[0])
            height_pts = float(box[3] - box[1])
            dims.append((width_pts, height_pts))
    return dims


def extract_images_from_pdf(pdf_path: Path, extract_dir: Path, job_id: str) -> tuple[list[Path], list[tuple]]:
    """Extract images from a PDF ONCE. Returns (extracted_file_paths, page_dimensions).

    This is the expensive I/O step (pdfimages subprocess + pikepdf page scan)
    that should only run ONCE per job, not repeated for every compression tier.
    """
    extract_dir.mkdir(parents=True, exist_ok=True)

    input_mb = pdf_path.stat().st_size / (1024 * 1024)
    logger.info(
        f"[extract_start] pdfimages on {input_mb:.2f} MB PDF",
        extra={"job_id": job_id, "event": "extract_start", "input_mb": round(input_mb, 2)},
    )

    _ext_start = time.monotonic()
    try:
        subprocess.run(
            ["pdfimages", "-all", "-j", "-jp2", str(pdf_path), str(extract_dir / "img")],
            check=True,
            capture_output=True,
            timeout=300
        )
    except subprocess.CalledProcessError as e:
        logger.error(f"pdfimages failed: {e.stderr.decode()}", extra={"job_id": job_id})
        raise RuntimeError(f"Image extraction failed: {e.stderr.decode()}")

    extracted_files = sorted(extract_dir.glob("img-*"))
    elapsed_ms = int((time.monotonic() - _ext_start) * 1000)

    if not extracted_files:
        logger.warning(f"No images extracted from {pdf_path}", extra={"job_id": job_id})
        return [], []

    logger.info(
        f"[extract_done] Extracted {len(extracted_files)} images in {elapsed_ms}ms",
        extra={
            "job_id": job_id,
            "event": "extract_done",
            "image_count": len(extracted_files),
            "elapsed_ms": elapsed_ms,
        }
    )

    page_dims = get_page_dimensions(pdf_path)
    return extracted_files, page_dims


def _process_single_image(
    i: int,
    img_path: Path,
    page_dims: list[tuple],
    tier_config: dict,
    target_dpi: int,
    resample_method,
    processed_dir: Path,
    job_id: str,
) -> tuple[int, Path | None]:
    """Process a single image for a compression tier. Returns (index, output_path|None).

    Extracted from the loop body so it can run in a ThreadPoolExecutor.
    PIL releases the GIL during resize/encode/decode, giving real CPU
    parallelism across threads.
    """
    try:
        start_time = time.time()
        with Image.open(img_path) as img:
            # Estimate current DPI
            page_idx = min(i, len(page_dims) - 1)
            page_w_pts, page_h_pts = page_dims[page_idx]
            page_w_in = page_w_pts / 72.0

            curr_dpi = img.width / page_w_in if page_w_in > 0 else 300

            # Decision: Only downsample if current DPI > target DPI * 1.1
            final_img = img
            if curr_dpi > (target_dpi * 1.1):
                scale = target_dpi / curr_dpi
                new_size = (int(img.width * scale), int(img.height * scale))

                # Use draft() to pre-shrink at decode time for JPEG inputs
                # This avoids decoding the full-resolution image into memory.
                if img.format == "JPEG" and scale < 0.5:
                    # draft() picks the fastest DCT scale (1/2, 1/4, 1/8)
                    target_mode = "L" if tier_config["grayscale"] else "RGB"
                    img.draft(target_mode, new_size)
                    img.load()
                    # After draft(), the image is already partially shrunk;
                    # resize to the exact target size.
                    final_img = img.resize(new_size, resample_method)
                else:
                    final_img = img.resize(new_size, resample_method)
            else:
                final_img = img

            # Color conversion
            if tier_config["grayscale"] and final_img.mode != "L":
                final_img = final_img.convert("L")
            elif not tier_config["grayscale"] and final_img.mode == "RGBA":
                final_img = final_img.convert("RGB")

            # Save as JPEG with Huffman optimization (lossless ~5-10% size reduction).
            out_path = processed_dir / f"page_{i:04d}.jpg"
            final_img.save(
                out_path,
                "JPEG",
                quality=tier_config["quality"],
                subsampling=tier_config["subsampling"],
                optimize=True,
            )

        return (i, out_path)

    except Exception as e:
        logger.warning(f"Failed to process image {img_path}: {e}", extra={"job_id": job_id})
        return (i, None)


# Thread pool for parallel image processing within a worker process.
# PIL releases the GIL during resize/encode/decode, so threads give real
# CPU parallelism. max_workers=2 matches 2 vCPU and caps peak memory at
# ~2 decoded images in flight.
_IMG_THREAD_WORKERS = 2


def process_images_for_tier(
    extracted_files: list[Path],
    page_dims: list[tuple],
    tier: int,
    tier_dir: Path,
    job_id: str,
) -> list[Path]:
    """Resize and re-encode already-extracted images for a specific compression tier.

    Performance optimizations:
    - BILINEAR resampling for tiers 0-2 (~3x faster than LANCZOS).
    - NEAREST resampling for tiers 3-4 (~10x faster, acceptable at low quality).
    - draft() pre-shrink at decode time for large images (avoids full decode).
    - optimize=False on JPEG save (~30% faster encoding, negligible size difference).
    - ThreadPoolExecutor(max_workers=2) for parallel processing — PIL releases
      the GIL during image ops, so threads give real CPU parallelism on 2 vCPU.
    """
    from concurrent.futures import ThreadPoolExecutor, as_completed

    config = TIER_CONFIGS.get(tier, TIER_CONFIGS[5])
    target_dpi = config["dpi"]

    # Ensure we never drift below absolute floor
    if target_dpi < ABSOLUTE_FLOOR_DPI:
        target_dpi = ABSOLUTE_FLOOR_DPI

    # Use BILINEAR across all tiers so lower-DPI text and IDs remain readable.
    resample_method = Image.Resampling.BILINEAR

    processed_dir = tier_dir / "processed"
    processed_dir.mkdir(parents=True, exist_ok=True)

    total = len(extracted_files)
    logger.info(
        f"[rebuild_tier_start] tier={tier} pages={total} dpi={target_dpi} q={config['quality']}",
        extra={
            "job_id": job_id,
            "event": "rebuild_tier_start",
            "tier": tier,
            "pages": total,
        },
    )
    _tier_start = time.monotonic()

    PROGRESS_EVERY = max(10, total // 8) if total else 10
    completed = 0

    def _log_progress():
        if total and (completed == total or completed % PROGRESS_EVERY == 0):
            elapsed_ms = int((time.monotonic() - _tier_start) * 1000)
            logger.info(
                f"[rebuild_progress] tier={tier} page {completed}/{total} ({elapsed_ms}ms)",
                extra={
                    "job_id": job_id,
                    "event": "rebuild_progress",
                    "tier": tier,
                    "completed": completed,
                    "total": total,
                    "elapsed_ms": elapsed_ms,
                },
            )

    # For small batches (≤2 images), serial is faster than thread overhead
    if len(extracted_files) <= _IMG_THREAD_WORKERS:
        results = []
        for i, img_path in enumerate(extracted_files):
            _, out_path = _process_single_image(
                i, img_path, page_dims, config, target_dpi,
                resample_method, processed_dir, job_id,
            )
            if out_path is not None:
                results.append((i, out_path))
            completed += 1
            _log_progress()
    else:
        # Parallel processing — 2 threads keeps peak memory bounded on
        # 2GB RAM while still leveraging both vCPUs via PIL GIL release.
        results = []
        with ThreadPoolExecutor(max_workers=_IMG_THREAD_WORKERS) as pool:
            futures = {
                pool.submit(
                    _process_single_image,
                    i, img_path, page_dims, config, target_dpi,
                    resample_method, processed_dir, job_id,
                ): i
                for i, img_path in enumerate(extracted_files)
            }
            for future in as_completed(futures):
                idx, out_path = future.result()
                if out_path is not None:
                    results.append((idx, out_path))
                completed += 1
                _log_progress()

    # Sort by original index to preserve page ordering (critical for PDF rebuild)
    results.sort(key=lambda x: x[0])

    elapsed_ms = int((time.monotonic() - _tier_start) * 1000)
    logger.info(
        f"[rebuild_tier_done] tier={tier} {len(results)}/{total} pages in {elapsed_ms}ms",
        extra={
            "job_id": job_id,
            "event": "rebuild_tier_done",
            "tier": tier,
            "kept": len(results),
            "total": total,
            "elapsed_ms": elapsed_ms,
        },
    )
    return [path for _, path in results]


def preprocess_scanned_pdf(pdf_path: Path, tier: int, work_dir: Path, job_id: str) -> list[Path]:
    """Legacy wrapper: Extract + process in one call.

    For new code, prefer extract_images_from_pdf() + process_images_for_tier()
    to avoid redundant extraction across tiers.

    Returns a list of paths to processed JPEG images in page order.
    """
    extract_dir = work_dir / "extracted"
    extracted_files, page_dims = extract_images_from_pdf(pdf_path, extract_dir, job_id)
    if not extracted_files:
        return []
    return process_images_for_tier(extracted_files, page_dims, tier, work_dir, job_id)
