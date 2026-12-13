import { useEffect, useRef, useState } from 'react';
import { Spinner } from './ui';

function base64ToBuffer(base64: string): ArrayBuffer {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return bytes.buffer;
}

export function DocxPreview({ base64 }: { base64: string }) {
  const hostRef = useRef<HTMLDivElement>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const { renderAsync } = await import('docx-preview');
        if (!hostRef.current) return;
        hostRef.current.innerHTML = '';
        await renderAsync(base64ToBuffer(base64), hostRef.current, undefined, {
          className: 'docx',
          inWrapper: true,
          ignoreWidth: true,
          ignoreHeight: true,
          breakPages: true,
        });
      } catch (cause) {
        if (!cancelled) setError(cause instanceof Error ? cause.message : String(cause));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [base64]);

  if (error) return <div className="p-4 text-[11.5px] text-danger">{error}</div>;
  return (
    <div className="h-full overflow-auto bg-[#f3f3f1] p-3 scroll-thin">
      <div ref={hostRef} className="mx-auto max-w-[840px] bg-white shadow" />
    </div>
  );
}

export function XlsxPreview({ base64 }: { base64: string }) {
  const [rows, setRows] = useState<unknown[][]>([]);
  const [sheet, setSheet] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const XLSX = await import('xlsx');
        const workbook = XLSX.read(base64ToBuffer(base64), { type: 'array' });
        const name = workbook.SheetNames[0];
        if (!name) return;
        const worksheet = workbook.Sheets[name];
        const data = XLSX.utils.sheet_to_json<unknown[]>(worksheet, { header: 1, defval: '' });
        if (!cancelled) {
          setSheet(name);
          setRows(data.slice(0, 500));
        }
      } catch (cause) {
        if (!cancelled) setError(cause instanceof Error ? cause.message : String(cause));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [base64]);

  if (error) return <div className="p-4 text-[11.5px] text-danger">{error}</div>;
  if (!rows.length) return <div className="flex h-24 items-center justify-center"><Spinner /></div>;
  return (
    <div className="h-full overflow-auto bg-surface p-2 scroll-thin">
      <div className="mb-1 text-[10px] uppercase tracking-wide text-faint">{sheet}</div>
      <table className="min-w-full border-collapse text-[11px]">
        <tbody>
          {rows.map((row, rowIndex) => (
            <tr key={rowIndex} className={rowIndex === 0 ? 'bg-raised font-medium text-ink' : 'text-muted'}>
              {row.map((cell, cellIndex) => (
                <td key={cellIndex} className="max-w-[240px] truncate border border-line/70 px-2 py-1">
                  {String(cell ?? '')}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
