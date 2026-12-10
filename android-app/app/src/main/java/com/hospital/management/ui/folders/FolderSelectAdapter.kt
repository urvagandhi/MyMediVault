package com.hospital.management.ui.folders

import android.graphics.Color
import android.view.LayoutInflater
import android.view.View
import android.view.ViewGroup
import android.widget.TextView
import androidx.core.content.ContextCompat
import androidx.core.graphics.ColorUtils
import androidx.recyclerview.widget.RecyclerView
import com.google.android.material.card.MaterialCardView
import com.google.android.material.checkbox.MaterialCheckBox
import com.hospital.management.R
import com.hospital.management.data.models.Folder

class FolderSelectAdapter(
    private val folders: List<Folder>,
    private val onSelectionChanged: (selectedNames: List<String>) -> Unit
) : RecyclerView.Adapter<FolderSelectAdapter.ViewHolder>() {

    private val selectedNames = LinkedHashSet<String>().apply {
        folders.filter { it.fileCount > 0 }.forEach { add(it.name) }
    }

    val nonEmptyCount: Int = folders.count { it.fileCount > 0 }

    fun getSelectedFolders(): List<String> =
        folders.filter { it.fileCount > 0 && selectedNames.contains(it.name) }.map { it.name }

    fun areAllNonEmptySelected(): Boolean =
        nonEmptyCount > 0 && selectedNames.size == nonEmptyCount

    fun toggleSelectAll() {
        if (areAllNonEmptySelected()) {
            selectedNames.clear()
        } else {
            folders.filter { it.fileCount > 0 }.forEach { selectedNames.add(it.name) }
        }
        notifyDataSetChanged()
        onSelectionChanged(getSelectedFolders())
    }

    override fun onCreateViewHolder(parent: ViewGroup, viewType: Int): ViewHolder {
        val view = LayoutInflater.from(parent.context)
            .inflate(R.layout.item_folder_select, parent, false)
        return ViewHolder(view)
    }

    override fun onBindViewHolder(holder: ViewHolder, position: Int) {
        val folder = folders[position]
        val isEmpty = folder.fileCount == 0
        val isChecked = !isEmpty && selectedNames.contains(folder.name)
        val context = holder.itemView.context

        holder.tvName.text = folder.name.replaceFirstChar {
            if (it.isLowerCase()) it.titlecase() else it.toString()
        }
        holder.tvCount.text = when (folder.fileCount) {
            0 -> "No files"
            1 -> "1 file"
            else -> "${folder.fileCount} files"
        }

        holder.cbFolder.isChecked = isChecked
        holder.cbFolder.isEnabled = !isEmpty
        holder.card.isEnabled = !isEmpty
        holder.card.isClickable = !isEmpty

        val strokeNeutral = ContextCompat.getColor(context, R.color.color_glass_stroke)
        val primaryColor = ContextCompat.getColor(context, R.color.primary)
        val selectedBg = ColorUtils.setAlphaComponent(primaryColor, 28)

        if (isEmpty) {
            holder.card.alpha = 0.45f
            holder.card.strokeColor = strokeNeutral
            holder.card.setCardBackgroundColor(ContextCompat.getColor(context, R.color.surface_variant))
        } else if (isChecked) {
            holder.card.alpha = 1.0f
            holder.card.strokeColor = primaryColor
            holder.card.setCardBackgroundColor(selectedBg)
        } else {
            holder.card.alpha = 1.0f
            holder.card.strokeColor = strokeNeutral
            holder.card.setCardBackgroundColor(ContextCompat.getColor(context, R.color.surface))
        }

        holder.card.setOnClickListener {
            if (isEmpty) return@setOnClickListener
            if (selectedNames.contains(folder.name)) {
                selectedNames.remove(folder.name)
            } else {
                selectedNames.add(folder.name)
            }
            notifyItemChanged(holder.bindingAdapterPosition)
            onSelectionChanged(getSelectedFolders())
        }
    }

    override fun getItemCount(): Int = folders.size

    class ViewHolder(view: View) : RecyclerView.ViewHolder(view) {
        val card: MaterialCardView = view.findViewById(R.id.cardFolderItem)
        val cbFolder: MaterialCheckBox = view.findViewById(R.id.cbFolder)
        val tvName: TextView = view.findViewById(R.id.tvFolderName)
        val tvCount: TextView = view.findViewById(R.id.tvFolderCount)
    }
}
