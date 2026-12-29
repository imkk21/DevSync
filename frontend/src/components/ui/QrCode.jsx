import { useEffect, useRef } from 'react';
import { GoDownload } from 'react-icons/go';
import { qrMatrix } from '../../lib/qr';
import { saveAs } from '../../lib/browser';
import Button from './Button';

const DOT = 12; // big enough to print
const BORDER = 4; // scanners need this much white around it

// A link as a QR code, always dark on white so every scanner can read it
export default function QrCode({ text, name }) {
  const canvas = useRef(null);
  useEffect(() => {
    const rows = qrMatrix(text);
    const el = canvas.current;
    el.width = el.height = (rows.length + BORDER * 2) * DOT;
    const c = el.getContext('2d');
    c.fillStyle = '#fff';
    c.fillRect(0, 0, el.width, el.height);
    c.fillStyle = '#000';
    rows.forEach((row, y) => row.forEach((dark, x) => dark && c.fillRect((x + BORDER) * DOT, (y + BORDER) * DOT, DOT, DOT)));
  }, [text]);
  return (
    <div className="flex flex-col items-center gap-3">
      <canvas ref={canvas} role="img" aria-label={`QR code for ${text}`} className="h-52 w-52 rounded-md border border-line" />
      <Button size="sm" variant="secondary" onClick={() => canvas.current.toBlob((blob) => blob && saveAs(`${name} QR code.png`, blob))}>
        <GoDownload size={14} /> Save picture
      </Button>
    </div>
  );
}
