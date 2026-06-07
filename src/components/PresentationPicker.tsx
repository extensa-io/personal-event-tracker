'use client';

interface Presentation {
  _id: string;
  name: string;
}

interface PresentationPickerProps {
  presentations: Presentation[];
  presentationId: string;
  presentationName: string;
  onChange: (next: { presentationId: string; presentationName: string }) => void;
  className?: string;
}

const OTHER = '__other__';

export function PresentationPicker({
  presentations,
  presentationId,
  presentationName,
  onChange,
  className,
}: PresentationPickerProps) {
  const isOther = presentationId === OTHER;
  const selectValue = isOther
    ? OTHER
    : presentationId && presentations.some(p => p._id === presentationId)
    ? presentationId
    : '';

  return (
    <div className={className}>
      <select
        value={selectValue}
        onChange={e => {
          const value = e.target.value;
          if (value === OTHER) {
            onChange({ presentationId: OTHER, presentationName: '' });
          } else if (value === '') {
            onChange({ presentationId: '', presentationName: '' });
          } else {
            const p = presentations.find(p => p._id === value);
            onChange({ presentationId: value, presentationName: p?.name || '' });
          }
        }}
        className="block w-full px-3 py-2 bg-white border border-gray-200 rounded-lg text-sm text-mongodb-evergreen focus:outline-none focus:ring-2 focus:ring-mongodb-green focus:border-transparent cursor-pointer"
      >
        <option value="">Select presentation...</option>
        {presentations.map(p => (
          <option key={p._id} value={p._id}>
            {p.name}
          </option>
        ))}
        <option value={OTHER}>Other (add new)…</option>
      </select>
      {isOther && (
        <input
          type="text"
          value={presentationName}
          onChange={e => onChange({ presentationId: OTHER, presentationName: e.target.value })}
          placeholder="New presentation name"
          className="mt-2 block w-full px-3 py-2 bg-white border border-gray-200 rounded-lg text-sm text-mongodb-evergreen focus:outline-none focus:ring-2 focus:ring-mongodb-green focus:border-transparent"
        />
      )}
    </div>
  );
}

export const PRESENTATION_OTHER = OTHER;
