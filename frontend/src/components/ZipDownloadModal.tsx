import React, { useState, useEffect } from "react";
import { createPortal } from "react-dom";
import Spinner from "./Spinner";
import FolderSelectionGrid, { SelectableFolder } from "./FolderSelectionGrid";

interface ZipDownloadModalProps {
  isOpen: boolean;
  onClose: () => void;
  folders: SelectableFolder[];
  onConfirm: (selectedFolders: string[]) => void;
  loading?: boolean;
}

const ZipDownloadModal: React.FC<ZipDownloadModalProps> = ({
  isOpen,
  onClose,
  folders,
  onConfirm,
  loading = false,
}) => {
  const [selectedFolders, setSelectedFolders] = useState<string[]>([]);

  useEffect(() => {
    if (isOpen) {
      setSelectedFolders(
        folders.filter((f) => f.files.length > 0).map((f) => f.name),
      );
    }
  }, [isOpen, folders]);

  if (!isOpen) return null;

  return createPortal(
    <div className="fixed inset-0 z-[100] flex items-center justify-center">
      <div
        className="absolute inset-0 bg-neutral-900/60 backdrop-blur-sm"
        onClick={onClose}
      />
      <div className="relative bg-surface-white rounded-2xl shadow-modal ring-1 ring-neutral-200 max-w-2xl w-full mx-4 p-6">
        <h2 className="text-xl font-bold text-gray-900">Download as ZIP</h2>
        <p className="text-sm text-gray-500 mt-1">
          Select the folders you want to include in the ZIP archive.
        </p>

        <div className="mt-4">
          <FolderSelectionGrid
            folders={folders}
            selectedFolders={selectedFolders}
            onChange={setSelectedFolders}
          />
        </div>

        <div className="mt-5 flex justify-end space-x-3">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-sm text-gray-700 bg-gray-100 rounded-lg hover:bg-gray-200"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={() => {
              onClose();
              onConfirm(selectedFolders);
            }}
            disabled={loading || selectedFolders.length === 0}
            className="px-4 py-2 text-sm text-white bg-blue-600 rounded-lg hover:bg-blue-700 disabled:opacity-50 disabled:cursor-not-allowed flex items-center space-x-2"
          >
            {loading && <Spinner variant="scan" size="sm" />}
            <span>Download ZIP</span>
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
};

export default ZipDownloadModal;
