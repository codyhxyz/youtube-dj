// A button with press and release handlers (nudge, CUE), driven by pointer capture so a drag-off still releases.
import { useRef, type ButtonHTMLAttributes, type ReactNode } from 'react';

interface Props extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'onPointerDown' | 'onPointerUp'> {
  onPress: () => void;
  onRelease: () => void;
  children: ReactNode;
}

export function HoldButton({ onPress, onRelease, children, ...rest }: Props) {
  const down = useRef(false);
  const release = () => {
    if (!down.current) return;
    down.current = false;
    onRelease();
  };
  return (
    <button
      type="button"
      {...rest}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        down.current = true;
        onPress();
      }}
      onPointerUp={release}
      onPointerCancel={release}
      onLostPointerCapture={release}
      onKeyDown={(e) => {
        if ((e.key === ' ' || e.key === 'Enter') && !e.repeat && !down.current) {
          e.preventDefault();
          e.stopPropagation();
          down.current = true;
          onPress();
        }
      }}
      onKeyUp={(e) => {
        if (e.key === ' ' || e.key === 'Enter') {
          e.preventDefault();
          e.stopPropagation();
          release();
        }
      }}
    >
      {children}
    </button>
  );
}
