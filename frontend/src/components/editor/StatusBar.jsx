import { useEffect, useState } from 'react';
import { GoAlert } from 'react-icons/go';
import useSettingsStore from '../../store/settingsStore';
import { getLanguage } from '../../lib/languages';
import { runEditorAction } from './CodeEditor';

// Under the editor: where the cursor is, what's selected, problems, indentation and language.
// CodeEditor announces cursor moves as window events, so only this bar redraws on them.
export default function StatusBar({ language, readOnly, onGoToLine, onSettings }) {
  const [at, setAt] = useState(null); // { line, column, selected, lines, problems }
  const tabSize = useSettingsStore((s) => s.tabSize);
  useEffect(() => {
    const onCursor = (e) => setAt(e.detail);
    window.addEventListener('devsync:cursor', onCursor);
    return () => window.removeEventListener('devsync:cursor', onCursor);
  }, []);
  const item = 'rounded-sm px-1.5 hover:bg-canvas-muted hover:text-ink';

  return (
    <footer aria-label="Editor status" className="flex h-6 shrink-0 items-center gap-1 overflow-hidden whitespace-nowrap border-t border-line bg-canvas-subtle px-1.5 text-label-sm tabular-nums text-ink-muted">
      {at && (
        <>
          <button type="button" onClick={onGoToLine} title="Go to line" className={item}>Ln {at.line}, Col {at.column}</button>
          {at.selected > 0 && <span className="px-1.5">{at.selected} selected</span>}
          {at.problems > 0 && (
            <button type="button" onClick={() => runEditorAction('editor.action.marker.next')} title="Go to the next problem" className={`${item} inline-flex items-center gap-1 text-danger`}>
              <GoAlert size={12} aria-hidden="true" /> {at.problems} {at.problems === 1 ? 'problem' : 'problems'}
            </button>
          )}
          <span className="ml-auto hidden px-1.5 sm:inline">{at.lines} {at.lines === 1 ? 'line' : 'lines'}</span>
        </>
      )}
      {readOnly && <span className={`px-1.5 ${at ? '' : 'ml-auto'}`}>View only</span>}
      <button type="button" onClick={onSettings} title="Editor settings" className={`${item} hidden sm:inline ${at ? '' : 'ml-auto'}`}>Spaces: {tabSize}</button>
      <span className={`px-1.5 ${at ? 'ml-auto sm:ml-0' : ''}`}>{getLanguage(language).label}</span>
    </footer>
  );
}
