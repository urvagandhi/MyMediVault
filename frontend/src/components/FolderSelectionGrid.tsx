import React from "react";

export interface SelectableFolder {
  _id?: string;
  name: string;
  files: unknown[];
}

interface FolderSelectionGridProps {
  folders: SelectableFolder[];
  selectedFolders: string[];
  onChange: (selected: string[]) => void;
}

/**
 * 2-column folder picker with Select All / Deselect All toggle.
 * Empty folders (0 files) are disabled and cannot be selected.
 */
const FolderSelectionGrid: React.FC<FolderSelectionGridProps> = ({
  folders,
  selectedFolders,
  onChange,
}) => {
  const nonEmptyFolders = folders.filter((f) => f.files.length > 0);
  const selectedSet = new Set(selectedFolders);
  const allSelected =
    nonEmptyFolders.length > 0 &&
    nonEmptyFolders.every((f) => selectedSet.has(f.name));

  const handleToggleAll = () => {
    if (allSelected) {
      onChange([]);
    } else {
      onChange(nonEmptyFolders.map((f) => f.name));
    }
  };

  const handleToggleFolder = (folderName: string) => {
    if (selectedSet.has(folderName)) {
      onChange(selectedFolders.filter((name) => name !== folderName));
    } else {
      onChange([...selectedFolders, folderName]);
    }
  };

  return (
    <div>
      <div className="flex items-center justify-between mb-2">
        <span className="text-xs font-semibold uppercase tracking-wide text-gray-500">
          Folders ({selectedFolders.length} of {nonEmptyFolders.length} selected)
        </span>
        <button
          type="button"
          onClick={handleToggleAll}
          disabled={nonEmptyFolders.length === 0}
          className="text-xs font-semibold text-blue-600 hover:text-blue-700 disabled:text-gray-400 disabled:cursor-not-allowed transition-colors"
        >
          {allSelected ? "Deselect All" : "Select All"}
        </button>
      </div>

      <div className="grid grid-cols-2 gap-2 max-h-72 overflow-y-auto pr-1">
        {folders.map((folder) => {
          const isEmpty = folder.files.length === 0;
          const isChecked = !isEmpty && selectedSet.has(folder.name);

          return (
            <label
              key={folder._id || folder.name}
              title={folder.name}
              className={`flex items-center gap-2.5 p-2.5 rounded-xl border text-left transition-all select-none ${
                isEmpty
                  ? "border-gray-200 bg-gray-50 opacity-50 cursor-not-allowed"
                  : isChecked
                    ? "border-blue-500 bg-blue-50/70 cursor-pointer"
                    : "border-gray-200 bg-white hover:border-gray-300 cursor-pointer"
              }`}
            >
              <input
                type="checkbox"
                checked={isChecked}
                disabled={isEmpty}
                onChange={() => handleToggleFolder(folder.name)}
                className="w-4 h-4 text-blue-600 rounded border-gray-300 focus:ring-blue-500 shrink-0 disabled:cursor-not-allowed"
              />
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium text-gray-900 capitalize truncate">
                  {folder.name}
                </p>
                <p className="text-xs text-gray-500">
                  {isEmpty
                    ? "No files"
                    : `${folder.files.length} file${folder.files.length !== 1 ? "s" : ""}`}
                </p>
              </div>
            </label>
          );
        })}
      </div>
    </div>
  );
};

export default FolderSelectionGrid;
