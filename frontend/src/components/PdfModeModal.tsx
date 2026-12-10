import React, { useState, useEffect } from "react";
import { createPortal } from "react-dom";
import Spinner from "./Spinner";
import FolderSelectionGrid, { SelectableFolder } from "./FolderSelectionGrid";

type PdfMode = "merged" | "per-folder";

interface PdfModeModalProps {
  isOpen: boolean;
  onClose: () => void;
  folders: SelectableFolder[];
  onConfirm: (mode: PdfMode, selectedFolders: string[]) => void;
  loading?: boolean;
}

const PdfModeModal: React.FC<PdfModeModalProps> = ({
  isOpen,
  onClose,
  folders,
  onConfirm,
  loading = false,
}) => {
  const [selected, setSelected] = useState<PdfMode>("merged");
  const [selectedFolders, setSelectedFolders] = useState<string[]>([]);

  useEffect(() => {
    if (isOpen) {
      setSelectedFolders(
        folders.filter((f) => f.files.length > 0).map((f) => f.name),
      );
    }
  }, [isOpen, folders]);

  useEffect(() => {
    if (selectedFolders.length <= 1 && selected === "per-folder") {
      setSelected("merged");
    }
  }, [selectedFolders.length, selected]);

  if (!isOpen) return null;

  const options: { mode: PdfMode; title: string; subtitle: string; icon: string }[] = [
    {
      mode: "merged",
      title: "One merged PDF",
      subtitle: "All folders combined into a single PDF file with section headers",
      icon: "M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z",
    },
    {
      mode: "per-folder",
      title: "One PDF per folder",
      subtitle: "Each folder becomes its own PDF, downloaded together as a ZIP",
      icon: "M3 7v10a2 2 0 002 2h14a2 2 0 002-2V9a2 2 0 00-2-2h-6l-2-2H5a2 2 0 00-2 2z",
    },
  ];

  return createPortal(
    <div className="fixed inset-0 z-[100] flex items-center justify-center">
      <div className="absolute inset-0 bg-neutral-900/60 backdrop-blur-sm" onClick={onClose} />
      <div className="relative bg-surface-white rounded-2xl shadow-modal ring-1 ring-neutral-200 max-w-2xl w-full mx-4 p-6">
        <h2 className="text-xl font-bold text-gray-900">Download as PDF</h2>
        <p className="text-sm text-gray-500 mt-1">
          Select the folders to include and choose how you want to receive the files.
        </p>

        <div className="mt-4">
          <FolderSelectionGrid
            folders={folders}
            selectedFolders={selectedFolders}
            onChange={setSelectedFolders}
          />
        </div>

        <div className="mt-4">
          <span className="block text-xs font-semibold uppercase tracking-wide text-gray-500 mb-2">
            PDF Format
          </span>
          <div className="grid grid-cols-2 gap-2.5">
          {options.map((opt) => {
            const isOptionDisabled = opt.mode === "per-folder" && selectedFolders.length <= 1;
            const isSelected = selected === opt.mode && !isOptionDisabled;

            return (
              <button
                key={opt.mode}
                type="button"
                disabled={isOptionDisabled}
                onClick={() => setSelected(opt.mode)}
                className={`w-full text-left p-4 rounded-xl border-2 transition-all ${
                  isOptionDisabled
                    ? "border-gray-200 bg-gray-50 opacity-50 cursor-not-allowed"
                    : isSelected
                      ? "border-blue-600 bg-blue-50"
                      : "border-gray-200 hover:border-gray-300"
                }`}
              >
                <div className="flex items-start space-x-3">
                  <svg
                    className={`w-6 h-6 mt-0.5 ${
                      isSelected ? "text-blue-600" : "text-gray-400"
                    }`}
                    fill="none"
                    stroke="currentColor"
                    viewBox="0 0 24 24"
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      strokeWidth={2}
                      d={opt.icon}
                    />
                  </svg>
                  <div>
                    <p className="text-sm font-semibold text-gray-900">{opt.title}</p>
                    <p className="text-xs text-gray-500 mt-0.5">{opt.subtitle}</p>
                  </div>
                </div>
              </button>
            );
          })}
          </div>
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
              onConfirm(selected, selectedFolders);
            }}
            disabled={loading || selectedFolders.length === 0}
            className="px-4 py-2 text-sm text-white bg-red-600 rounded-lg hover:bg-red-700 disabled:opacity-50 disabled:cursor-not-allowed flex items-center space-x-2"
          >
            {loading && <Spinner variant="scan" size="sm" />}
            <span>Download</span>
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
};

export default PdfModeModal;
