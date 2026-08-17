'use client';

import { PresenterRole } from '@/server/models/enums';

interface Presenter {
  _id: string;
  name: string;
  role: string;
}

interface PresenterPickerProps {
  presenters: Presenter[];
  presenterId: string;
  presenterName: string;
  presenterRole: string;
  onChange: (next: {
    presenterId: string;
    presenterName: string;
    presenterRole: string;
  }) => void;
  className?: string;
}

const OTHER = '__other__';

const selectClass =
  'block w-full px-3 py-2 bg-white border border-gray-200 rounded-lg text-sm text-mongodb-evergreen focus:outline-none focus:ring-2 focus:ring-mongodb-green focus:border-transparent cursor-pointer';
const inputClass =
  'block w-full px-3 py-2 bg-white border border-gray-200 rounded-lg text-sm text-mongodb-evergreen focus:outline-none focus:ring-2 focus:ring-mongodb-green focus:border-transparent';

export function PresenterPicker({
  presenters,
  presenterId,
  presenterName,
  presenterRole,
  onChange,
  className,
}: PresenterPickerProps) {
  const isOther = presenterId === OTHER;

  // Legacy sessions store only a name, with no _id. Fall back to matching on
  // name so an existing event still shows its presenter selected.
  const matchedByName = presenters.find(p => p.name === presenterName);
  const selectValue = isOther
    ? OTHER
    : presenterId && presenters.some(p => p._id === presenterId)
    ? presenterId
    : matchedByName?._id || '';

  return (
    <div className={className}>
      <select
        value={selectValue}
        onChange={e => {
          const value = e.target.value;
          if (value === OTHER) {
            onChange({ presenterId: OTHER, presenterName: '', presenterRole: '' });
          } else if (value === '') {
            onChange({ presenterId: '', presenterName: '', presenterRole: '' });
          } else {
            const p = presenters.find(p => p._id === value);
            // Selecting a known presenter prefills their default role.
            onChange({
              presenterId: value,
              presenterName: p?.name || '',
              presenterRole: p?.role || '',
            });
          }
        }}
        className={selectClass}
      >
        <option value="">Select presenter...</option>
        {presenters.map(p => (
          <option key={p._id} value={p._id}>
            {p.name}
          </option>
        ))}
        <option value={OTHER}>Other (add new)…</option>
      </select>

      {isOther && (
        <>
          <input
            type="text"
            value={presenterName}
            onChange={e =>
              onChange({ presenterId: OTHER, presenterName: e.target.value, presenterRole })
            }
            placeholder="New presenter name"
            className={`mt-2 ${inputClass}`}
          />
          <select
            value={presenterRole}
            onChange={e =>
              onChange({ presenterId: OTHER, presenterName, presenterRole: e.target.value })
            }
            className={`mt-2 ${selectClass}`}
          >
            <option value="">Select role for new presenter...</option>
            {Object.values(PresenterRole).map(role => (
              <option key={role} value={role}>
                {role}
              </option>
            ))}
          </select>
        </>
      )}
    </div>
  );
}

export const PRESENTER_OTHER = OTHER;
