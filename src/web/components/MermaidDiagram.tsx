import { useEffect, useRef, useState } from 'react';

let sequence = 0;

export function MermaidDiagram({ code }: { code: string }) {
  const hostRef = useRef<HTMLDivElement>(null);
  const [error, setError] = useState('');
  const [ready, setReady] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setError('');
    setReady(false);
    void (async () => {
      try {
        const mermaid = (await import('mermaid')).default;
        mermaid.initialize({
          startOnLoad: false,
          securityLevel: 'strict',
          theme: document.documentElement.dataset.theme === 'light' ? 'default' : 'dark',
        });
        const id = `yfy-mermaid-${Date.now()}-${sequence++}`;
        const { svg } = await mermaid.render(id, code);
        if (!cancelled && hostRef.current) {
          hostRef.current.innerHTML = svg;
          setReady(true);
        }
      } catch (cause) {
        if (!cancelled) setError(cause instanceof Error ? cause.message : String(cause));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [code]);

  if (error) {
    return <pre className="overflow-x-auto rounded-lg bg-canvas p-3 font-mono text-[11px] text-danger">{code}</pre>;
  }
  return (
    <div className="my-2 overflow-x-auto">
      <div ref={hostRef} className="flex min-h-[40px] justify-center" />
      {!ready ? <div className="text-center text-[10px] text-faint">mermaid…</div> : null}
    </div>
  );
}
