import { Fragment, useRef, useState } from 'react';
import Avatar from './Avatar';

// Textarea that suggests workspace members after "@". Enter submits (Shift+Enter for a new line).
// people: [{ id, name, avatar_url }]
export default function MentionTextarea({ value, onChange, onSubmit, people, placeholder, label, rows = 2, autoFocus, className = '' }) {
  const ref = useRef(null);
  const [mention, setMention] = useState(null); // { start, query }
  const [index, setIndex] = useState(0);

  const matches = mention
    ? people.filter((p) => p.name.toLowerCase().includes(mention.query.toLowerCase())).slice(0, 6)
    : [];

  const track = (text, caret) => {
    const m = /(^|\s)@([^\s@]*(?: [^\s@]*)?)$/.exec(text.slice(0, caret));
    setMention(m ? { start: caret - m[2].length - 1, query: m[2] } : null);
    setIndex(0);
  };

  const pick = (person) => {
    const caret = ref.current.selectionStart;
    const next = `${value.slice(0, mention.start)}@${person.name} ${value.slice(caret)}`;
    onChange(next);
    setMention(null);
    requestAnimationFrame(() => {
      const at = mention.start + person.name.length + 2;
      ref.current?.setSelectionRange(at, at);
      ref.current?.focus();
    });
  };

  const onKeyDown = (e) => {
    if (matches.length) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        setIndex((i) => (i + (e.key === 'ArrowDown' ? 1 : -1) + matches.length) % matches.length);
        return;
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        pick(matches[index]);
        return;
      }
      if (e.key === 'Escape') {
        e.stopPropagation();
        setMention(null);
        return;
      }
    }
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      if (value.trim()) onSubmit();
    }
  };

  return (
    <div className="relative">
      <textarea
        ref={ref}
        value={value}
        rows={rows}
        autoFocus={autoFocus}
        aria-label={label}
        placeholder={placeholder}
        onChange={(e) => {
          onChange(e.target.value);
          track(e.target.value, e.target.selectionStart);
        }}
        onKeyDown={onKeyDown}
        onBlur={() => setTimeout(() => setMention(null), 150)}
        className={`input input-multiline min-h-0 py-2 ${className}`}
      />
      {matches.length > 0 && (
        <ul role="listbox" aria-label="Mention someone" className="menu absolute bottom-full left-0 z-20 mb-1 w-56">
          {matches.map((p, i) => (
            <li key={p.id} role="option" aria-selected={i === index}>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => pick(p)}
                className={`menu-item ${i === index ? 'bg-canvas-muted' : ''}`}
              >
                <Avatar name={p.name} id={p.id} src={p.avatar_url} size={20} />
                <span className="truncate">{p.name}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// Rendered text with "@Name" emphasised, links clickable, and `code` and ```blocks``` set as code
export function withMentions(text, names) {
  const who = names.map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
  const pattern = new RegExp(`(\`\`\`[\\s\\S]+?\`\`\`|\`[^\`\\n]+\`|https?://[^\\s<>"\`]+${who && `|@(?:${who})`})`, 'g');
  return text.split(pattern).map((part, i) => {
    if (i % 2 === 0) return part;
    if (part.startsWith('```')) {
      const code = part.slice(3, -3).replace(/^\w*\n/, '').trimEnd(); // the first line may name the language
      return <code key={i} className="my-1 block overflow-x-auto whitespace-pre rounded-md border border-line bg-canvas-subtle p-2 font-mono text-code-sm">{code}</code>;
    }
    if (part.startsWith('`')) return <code key={i} className="rounded bg-canvas-muted px-1 font-mono text-code-sm">{part.slice(1, -1)}</code>;
    if (part.startsWith('@')) return <strong key={i} className="font-semibold text-brand-fg">{part}</strong>;
    const url = part.replace(part.includes('(') ? /[.,;:!?]+$/ : /[.,;:!?)]+$/, ''); // the sentence's punctuation, not the link's
    return <Fragment key={i}><a href={url} target="_blank" rel="noopener noreferrer" className="text-brand-fg underline underline-offset-2">{url}</a>{part.slice(url.length)}</Fragment>;
  });
}
