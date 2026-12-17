/**
 * OptimizedImage — high-performance responsive image wrapper.
 *
 * Features:
 *   • <picture> with AVIF -> WebP -> JPEG progressive fallback
 *   • Responsive srcSet (800w / 1400w) + sizes
 *   • Instant LQIP (Low-Quality Image Placeholder) blur-up layer
 *   • Smooth opacity fade-in once loaded (respecting prefers-reduced-motion)
 *   • Priority hints (fetchPriority="high", loading="eager") for LCP hero assets
 */

import React, { useEffect, useRef, useState } from "react";
import type { AuthImageAsset, ResolvedImageSources } from "../assets/auth/manifest";

interface OptimizedImageProps {
  asset: AuthImageAsset;
  alt: string;
  sizes?: string;
  priority?: boolean;
  className?: string;
  imgClassName?: string;
  ariaHidden?: boolean;
}

const resolvedCache = new Map<string, ResolvedImageSources>();

export const OptimizedImage: React.FC<OptimizedImageProps> = ({
  asset,
  alt,
  sizes = "(min-width: 768px) 50vw, 100vw",
  priority = true,
  className = "",
  imgClassName = "w-full h-full object-cover",
  ariaHidden = false,
}) => {
  const [sources, setSources] = useState<ResolvedImageSources | null>(
    () => resolvedCache.get(asset.id) ?? null,
  );
  const [loaded, setLoaded] = useState(false);
  const imgRef = useRef<HTMLImageElement | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoaded(false);

    const cached = resolvedCache.get(asset.id);
    if (cached) {
      setSources(cached);
      return;
    }

    asset.load().then((res) => {
      resolvedCache.set(asset.id, res);
      if (!cancelled) setSources(res);
    });

    return () => {
      cancelled = true;
    };
  }, [asset]);

  useEffect(() => {
    if (imgRef.current?.complete && imgRef.current.naturalWidth > 0) {
      setLoaded(true);
    }
  }, [sources]);

  const hasPositionClass = /\b(absolute|fixed|sticky|relative)\b/.test(className);

  return (
    <div
      className={`${hasPositionClass ? "" : "relative "}overflow-hidden ${className}`}
      aria-hidden={ariaHidden || undefined}
    >
      {/* Instant 24px LQIP blur-up placeholder */}
      <img
        src={asset.lqip}
        alt=""
        aria-hidden="true"
        className={`absolute inset-0 w-full h-full object-cover scale-105 blur-xl transition-opacity duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none ${
          loaded ? "opacity-0" : "opacity-100"
        }`}
      />

      {sources && (
        <picture className="block w-full h-full">
          <source
            type="image/avif"
            srcSet={`${sources.avif800} 800w, ${sources.avif1400} 1400w`}
            sizes={sizes}
          />
          <source
            type="image/webp"
            srcSet={`${sources.webp800} 800w, ${sources.webp1400} 1400w`}
            sizes={sizes}
          />
          <img
            ref={imgRef}
            src={sources.fallback}
            alt={ariaHidden ? "" : alt}
            width={asset.width}
            height={asset.height}
            loading={priority ? "eager" : "lazy"}
            fetchPriority={priority ? "high" : "auto"}
            decoding="async"
            onLoad={() => setLoaded(true)}
            className={`${imgClassName} transition-opacity duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none ${
              loaded ? "opacity-100" : "opacity-0"
            }`}
          />
        </picture>
      )}
    </div>
  );
};

export default OptimizedImage;
