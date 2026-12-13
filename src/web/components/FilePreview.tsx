import { useMemo } from 'react';
import { Markdown } from './Markdown';
import { MermaidDiagram } from './MermaidDiagram';
import { DocxPreview, XlsxPreview } from './OfficePreview';

function decodeBase64(base64: string): string {
  try {
    return new TextDecoder().decode(Uint8Array.from(atob(base64), (char) => char.charCodeAt(0)));
  } catch {
    return '';
  }
}

export function FilePreview({ name, mime, base64 }: { name: string; mime: string | null; base64: string }) {
  const text = useMemo(() => (mime?.startsWith('text/') || mime === 'application/json' || /\.(md|html|svg|mmd|mermaid)$/i.test(name) ? decodeBase64(base64) : ''), [base64, mime, name]);
  const dataUrl = `data:${mime ?? 'application/octet-stream'};base64,${base64}`;
  const extension = name.split('.').pop()?.toLowerCase() ?? '';

  if (extension === 'mmd' || extension === 'mermaid') {
    return (
      <div className="h-full overflow-auto p-4 scroll-thin">
        <MermaidDiagram code={text} />
      </div>
    );
  }
  if (extension === 'docx' || mime === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document') {
    return <DocxPreview base64={base64} />;
  }
  if (extension === 'xlsx' || extension === 'xls' || mime === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet') {
    return <XlsxPreview base64={base64} />;
  }
  if (mime === 'text/html' || extension === 'html') {
    return <iframe className="h-full w-full bg-white" sandbox="" srcDoc={text} title={name} />;
  }
  if (mime === 'image/svg+xml' || extension === 'svg') {
    return (
      <div className="flex h-full items-center justify-center overflow-auto bg-[#0b0f17] p-4">
        <img className="max-h-full max-w-full object-contain" src={dataUrl} alt={name} />
      </div>
    );
  }
  if (mime?.startsWith('image/')) {
    return (
      <div className="flex h-full items-center justify-center overflow-auto bg-[#0b0f17] p-4">
        <img className="max-h-full max-w-full object-contain" src={dataUrl} alt={name} />
      </div>
    );
  }
  if (mime === 'application/pdf' || extension === 'pdf') {
    return <iframe className="h-full w-full bg-white" src={dataUrl} title={name} />;
  }
  if (mime?.startsWith('audio/')) {
    return (
      <div className="flex h-full items-center justify-center p-6">
        <audio className="w-full max-w-[480px]" controls src={dataUrl} />
      </div>
    );
  }
  if (mime?.startsWith('video/')) {
    return (
      <div className="flex h-full items-center justify-center bg-black p-2">
        <video className="max-h-full max-w-full" controls src={dataUrl} />
      </div>
    );
  }
  if (mime === 'text/markdown' || extension === 'md') {
    return (
      <div className="h-full overflow-y-auto px-5 py-4 scroll-thin">
        <Markdown content={text} />
      </div>
    );
  }
  if (mime?.startsWith('text/') || mime === 'application/json' || extension === 'txt' || extension === 'log') {
    return <pre className="h-full overflow-auto whitespace-pre-wrap bg-canvas px-4 py-3 font-mono text-[11.5px] leading-6 text-muted scroll-thin">{text.slice(0, 500_000)}</pre>;
  }
  return (
    <div className="flex h-full flex-col items-center justify-center gap-2 text-[11.5px] text-faint">
      <span>{name}</span>
      <a className="text-brand hover:underline" href={dataUrl} download={name}>
        下载文件
      </a>
    </div>
  );
}
