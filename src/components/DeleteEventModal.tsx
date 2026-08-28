'use client';

import { useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { deleteEvent } from '@/lib/actions/events';

interface DeleteEventModalProps {
  eventId: string;
  eventName: string;
  isOpen: boolean;
  onClose: () => void;
}

export function DeleteEventModal({ eventId, eventName, isOpen, onClose }: DeleteEventModalProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  if (!isOpen) return null;

  const handleDelete = () => {
    startTransition(async () => {
      await deleteEvent(eventId);
      onClose();
      router.refresh();
    });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center">
      <div
        className="absolute inset-0 bg-mongodb-evergreen/60 backdrop-blur-sm"
        onClick={onClose}
      />
      <div className="relative bg-white rounded-2xl p-8 max-w-md w-full mx-4 shadow-2xl">
        <div className="text-center">
          <div className="w-14 h-14 mx-auto mb-6 bg-red-100 rounded-xl flex items-center justify-center">
            <svg
              className="w-8 h-8 text-red-600"
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                strokeWidth={1.5}
                d="M19 7l-.867 12.142A2 2 0 0116.138 21H7.862a2 2 0 01-1.995-1.858L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16"
              />
            </svg>
          </div>
          <h3 className="text-xl font-semibold text-mongodb-evergreen mb-2">
            Delete Event
          </h3>
          <p className="text-mongodb-slate mb-2">
            Are you sure you want to delete this event?
          </p>
          <p className="text-mongodb-evergreen font-medium mb-6 truncate">
            &ldquo;{eventName}&rdquo;
          </p>
          <p className="text-sm text-red-600 mb-8">
            This action cannot be undone.
          </p>
        </div>

        <div className="flex gap-4">
          <button
            type="button"
            onClick={onClose}
            disabled={isPending}
            className="flex-1 px-6 py-2.5 border border-gray-200 text-mongodb-slate rounded-lg hover:bg-gray-50 transition-colors disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleDelete}
            disabled={isPending}
            className="flex-1 px-6 py-2.5 bg-red-600 text-white font-medium rounded-lg hover:bg-red-700 transition-colors disabled:opacity-50"
          >
            {isPending ? 'Deleting...' : 'Delete'}
          </button>
        </div>
      </div>
    </div>
  );
}
