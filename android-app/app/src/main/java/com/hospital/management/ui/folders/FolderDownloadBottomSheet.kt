package com.hospital.management.ui.folders

import android.content.Context
import android.graphics.Color
import android.view.LayoutInflater
import android.view.View
import android.widget.LinearLayout
import android.widget.TextView
import androidx.core.content.ContextCompat
import androidx.core.graphics.ColorUtils
import androidx.recyclerview.widget.GridLayoutManager
import androidx.recyclerview.widget.RecyclerView
import com.google.android.material.bottomsheet.BottomSheetBehavior
import com.google.android.material.bottomsheet.BottomSheetDialog
import com.google.android.material.button.MaterialButton
import com.google.android.material.card.MaterialCardView
import com.hospital.management.R
import com.hospital.management.data.models.Folder

object FolderDownloadBottomSheet {

    fun showPdfSheet(
        context: Context,
        folders: List<Folder>,
        onConfirm: (mode: String, selectedFolders: List<String>) -> Unit,
        onCancel: (() -> Unit)? = null
    ) {
        show(
            context = context,
            folders = folders,
            isPdf = true,
            onConfirm = { mode, selected -> onConfirm(mode ?: "merged", selected) },
            onCancel = onCancel
        )
    }

    fun showZipSheet(
        context: Context,
        folders: List<Folder>,
        onConfirm: (selectedFolders: List<String>) -> Unit,
        onCancel: (() -> Unit)? = null
    ) {
        show(
            context = context,
            folders = folders,
            isPdf = false,
            onConfirm = { _, selected -> onConfirm(selected) },
            onCancel = onCancel
        )
    }

    private fun show(
        context: Context,
        folders: List<Folder>,
        isPdf: Boolean,
        onConfirm: (mode: String?, selectedFolders: List<String>) -> Unit,
        onCancel: (() -> Unit)?
    ) {
        val dialog = BottomSheetDialog(context)
        val view = LayoutInflater.from(context)
            .inflate(R.layout.bottom_sheet_folder_download, null, false)
        dialog.setContentView(view)

        dialog.setOnShowListener {
            val bottomSheet = dialog.findViewById<View>(
                com.google.android.material.R.id.design_bottom_sheet
            )
            if (bottomSheet != null) {
                val behavior = BottomSheetBehavior.from(bottomSheet)
                behavior.state = BottomSheetBehavior.STATE_EXPANDED
                behavior.skipCollapsed = true
            }
        }

        val tvTitle = view.findViewById<TextView>(R.id.tvSheetTitle)
        val tvSubtitle = view.findViewById<TextView>(R.id.tvSheetSubtitle)
        val tvCount = view.findViewById<TextView>(R.id.tvFolderSelectionCount)
        val btnToggleAll = view.findViewById<TextView>(R.id.btnToggleSelectAll)
        val rvFolders = view.findViewById<RecyclerView>(R.id.rvFolderSelect)
        val pdfSection = view.findViewById<LinearLayout>(R.id.pdfFormatSection)
        val cardMerged = view.findViewById<MaterialCardView>(R.id.cardMergedPdf)
        val cardPerFolder = view.findViewById<MaterialCardView>(R.id.cardPerFolderPdf)
        val btnCancel = view.findViewById<MaterialButton>(R.id.btnSheetCancel)
        val btnDownload = view.findViewById<MaterialButton>(R.id.btnSheetDownload)

        if (isPdf) {
            tvTitle.text = "Download as PDF"
            tvSubtitle.text = "Select the folders to include and choose how you want to receive the files."
            pdfSection.visibility = View.VISIBLE
            btnDownload.text = "Download"
        } else {
            tvTitle.text = "Download as ZIP"
            tvSubtitle.text = "Select the folders you want to include in the ZIP archive."
            pdfSection.visibility = View.GONE
            btnDownload.text = "Download ZIP"
        }

        var selectedMode = "merged"

        fun styleModeCards(selectedCount: Int) {
            val perFolderDisabled = selectedCount <= 1
            if (perFolderDisabled && selectedMode == "per-folder") {
                selectedMode = "merged"
            }

            val primaryColor = ContextCompat.getColor(context, R.color.primary)
            val selectedBg = ColorUtils.setAlphaComponent(primaryColor, 28)
            val surfaceColor = ContextCompat.getColor(context, R.color.surface)
            val variantColor = ContextCompat.getColor(context, R.color.surface_variant)
            val borderNeutral = ContextCompat.getColor(context, R.color.color_glass_stroke)

            // Merged card
            val mergedSelected = selectedMode == "merged"
            cardMerged.strokeColor = if (mergedSelected) primaryColor else borderNeutral
            cardMerged.setCardBackgroundColor(if (mergedSelected) selectedBg else surfaceColor)

            // Per-folder card
            cardPerFolder.isEnabled = !perFolderDisabled
            cardPerFolder.isClickable = !perFolderDisabled
            if (perFolderDisabled) {
                cardPerFolder.alpha = 0.45f
                cardPerFolder.strokeColor = borderNeutral
                cardPerFolder.setCardBackgroundColor(variantColor)
            } else {
                cardPerFolder.alpha = 1.0f
                val perSelected = selectedMode == "per-folder"
                cardPerFolder.strokeColor = if (perSelected) primaryColor else borderNeutral
                cardPerFolder.setCardBackgroundColor(if (perSelected) selectedBg else surfaceColor)
            }
        }

        lateinit var adapter: FolderSelectAdapter

        fun updateUiState(selected: List<String>) {
            val totalNonEmpty = adapter.nonEmptyCount
            tvCount.text = "FOLDERS (${selected.size} OF $totalNonEmpty SELECTED)"
            btnToggleAll.text = if (adapter.areAllNonEmptySelected()) "Deselect All" else "Select All"
            btnToggleAll.isEnabled = totalNonEmpty > 0
            btnDownload.isEnabled = selected.isNotEmpty()
            btnDownload.alpha = if (selected.isNotEmpty()) 1.0f else 0.5f
            if (isPdf) {
                styleModeCards(selected.size)
            }
        }

        adapter = FolderSelectAdapter(folders) { selected ->
            updateUiState(selected)
        }

        rvFolders.layoutManager = GridLayoutManager(context, 2)
        rvFolders.adapter = adapter
        updateUiState(adapter.getSelectedFolders())

        btnToggleAll.setOnClickListener {
            adapter.toggleSelectAll()
        }

        cardMerged.setOnClickListener {
            selectedMode = "merged"
            styleModeCards(adapter.getSelectedFolders().size)
        }

        cardPerFolder.setOnClickListener {
            if (adapter.getSelectedFolders().size <= 1) return@setOnClickListener
            selectedMode = "per-folder"
            styleModeCards(adapter.getSelectedFolders().size)
        }

        btnCancel.setOnClickListener {
            dialog.dismiss()
            onCancel?.invoke()
        }

        dialog.setOnCancelListener {
            onCancel?.invoke()
        }

        btnDownload.setOnClickListener {
            val selected = adapter.getSelectedFolders()
            if (selected.isEmpty()) return@setOnClickListener
            dialog.dismiss()
            onConfirm(if (isPdf) selectedMode else null, selected)
        }

        dialog.show()
    }
}
