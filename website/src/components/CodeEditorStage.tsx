import {
  Fragment,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { CSSProperties, PointerEvent as ReactPointerEvent, ReactNode } from 'react';
import { Box, Check, Copy, Layers } from 'lucide-react';
import '../styles/code-stage.css';
import CodeStage3D, { type CodeStagePulseTone } from './CodeStage3D';
import { tokenizeLines, type CodeLanguage } from '../utils/syntaxHighlight';

export interface CodeEditorStageProps {
  title: string;
  language: CodeLanguage;
  code: string;
  theme: 'dark' | 'light';
  editable?: boolean;
  onChange?: (nextCode: string) => void;
  pulse?: number;
  pulseTone?: CodeStagePulseTone;
  compact?: boolean;
  statusText?: string;
  statusTone?: 'ok' | 'warn' | 'error';
  extraActions?: ReactNode;
  defaultSpatial?: boolean;
  maxHeight?: string;
}

const computeLineIndex = (value: string, cursorPos: number): number => {
  const safePos = Math.max(0, Math.min(cursorPos, value.length));
  let line = 0;
  for (let i = 0; i < safePos; i += 1) {
    if (value.charCodeAt(i) === 10) {
      line += 1;
    }
  }
  return line;
};

const supportsPointerTilt = (): boolean => {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
    return false;
  }
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const coarsePointer = window.matchMedia('(pointer: coarse)').matches;
  return !reducedMotion && !coarsePointer;
};

export function CodeEditorStage({
  title,
  language,
  code,
  theme,
  editable = false,
  onChange,
  pulse = 0,
  pulseTone = 'accent',
  compact = false,
  statusText,
  statusTone,
  extraActions,
  defaultSpatial = true,
  maxHeight,
}: CodeEditorStageProps) {
  const [spatialEnabled, setSpatialEnabled] = useState<boolean>(() =>
    compact ? false : defaultSpatial
  );
  const [copied, setCopied] = useState(false);
  const [activeLine, setActiveLine] = useState(0);
  const [localPulse, setLocalPulse] = useState(0);

  const stageRef = useRef<HTMLDivElement>(null);
  const gutterRef = useRef<HTMLDivElement>(null);
  const preRef = useRef<HTMLPreElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const pointerRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const currentTiltRef = useRef<{ x: number; y: number }>({ x: 0, y: 0 });
  const tiltRafRef = useRef<number | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  const isSpatial = !compact && spatialEnabled;
  const effectivePulse = pulse + localPulse;

  const lines = useMemo(() => tokenizeLines(code, language), [code, language]);
  const lineCount = Math.max(1, lines.length);
  const clampedActiveLine = Math.min(activeLine, lineCount - 1);
  const activeLineRatio = useMemo(() => {
    if (!editable || lineCount <= 1) return 0.5;
    return Math.max(0, Math.min(1, clampedActiveLine / (lineCount - 1)));
  }, [editable, lineCount, clampedActiveLine]);

  const applyTiltStyles = useCallback((nx: number, ny: number) => {
    const el = stageRef.current;
    if (!el) return;
    const rx = (-ny * 2.1).toFixed(3);
    const ry = (nx * 2.5).toFixed(3);
    const sx = (50 + nx * 28).toFixed(2);
    const sy = (20 + ny * 24).toFixed(2);
    el.style.setProperty('--tilt-rx', `${rx}deg`);
    el.style.setProperty('--tilt-ry', `${ry}deg`);
    el.style.setProperty('--sheen-x', `${sx}%`);
    el.style.setProperty('--sheen-y', `${sy}%`);
  }, []);

  const resetTilt = useCallback(() => {
    pointerRef.current.x = 0;
    pointerRef.current.y = 0;
    currentTiltRef.current.x = 0;
    currentTiltRef.current.y = 0;
    if (tiltRafRef.current !== null) {
      window.cancelAnimationFrame(tiltRafRef.current);
      tiltRafRef.current = null;
    }
    applyTiltStyles(0, 0);
  }, [applyTiltStyles]);

  const scheduleTiltAnimation = useCallback(() => {
    if (!isSpatial || !supportsPointerTilt()) return;
    if (tiltRafRef.current !== null) return;

    const tick = () => {
      const target = pointerRef.current;
      const current = currentTiltRef.current;
      current.x += (target.x - current.x) * 0.16;
      current.y += (target.y - current.y) * 0.16;
      applyTiltStyles(current.x, current.y);

      if (
        Math.abs(target.x - current.x) > 0.002 ||
        Math.abs(target.y - current.y) > 0.002
      ) {
        tiltRafRef.current = window.requestAnimationFrame(tick);
      } else {
        current.x = target.x;
        current.y = target.y;
        applyTiltStyles(current.x, current.y);
        tiltRafRef.current = null;
      }
    };

    tiltRafRef.current = window.requestAnimationFrame(tick);
  }, [isSpatial, applyTiltStyles]);

  useEffect(() => {
    if (!isSpatial) {
      resetTilt();
    }
  }, [isSpatial, resetTilt]);

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return;
    }
    const motionMq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const pointerMq = window.matchMedia('(pointer: coarse)');
    const handleMediaChange = () => {
      if (motionMq.matches || pointerMq.matches) {
        resetTilt();
      }
    };
    motionMq.addEventListener('change', handleMediaChange);
    pointerMq.addEventListener('change', handleMediaChange);
    return () => {
      motionMq.removeEventListener('change', handleMediaChange);
      pointerMq.removeEventListener('change', handleMediaChange);
    };
  }, [resetTilt]);

  useEffect(() => {
    return () => {
      if (tiltRafRef.current !== null) {
        window.cancelAnimationFrame(tiltRafRef.current);
      }
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const handlePointerMove = useCallback(
    (event: ReactPointerEvent<HTMLDivElement>) => {
      if (!isSpatial || !supportsPointerTilt()) return;
      if (event.pointerType === 'touch') return;
      const el = stageRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const nx = Math.max(-1, Math.min(1, ((event.clientX - rect.left) / rect.width) * 2 - 1));
      const ny = Math.max(-1, Math.min(1, ((event.clientY - rect.top) / rect.height) * 2 - 1));
      pointerRef.current.x = nx;
      pointerRef.current.y = ny;
      scheduleTiltAnimation();
    },
    [isSpatial, scheduleTiltAnimation]
  );

  const handlePointerLeave = useCallback(() => {
    if (!isSpatial) return;
    pointerRef.current.x = 0;
    pointerRef.current.y = 0;
    scheduleTiltAnimation();
  }, [isSpatial, scheduleTiltAnimation]);

  const syncScrollFromTextarea = useCallback(() => {
    const ta = textareaRef.current;
    if (!ta) return;
    if (preRef.current) {
      preRef.current.scrollTop = ta.scrollTop;
      preRef.current.scrollLeft = ta.scrollLeft;
    }
    if (gutterRef.current) {
      gutterRef.current.scrollTop = ta.scrollTop;
    }
  }, []);

  const syncScrollFromPre = useCallback(() => {
    const pre = preRef.current;
    if (!pre || !gutterRef.current) return;
    gutterRef.current.scrollTop = pre.scrollTop;
  }, []);

  useLayoutEffect(() => {
    if (editable) {
      syncScrollFromTextarea();
    } else {
      syncScrollFromPre();
    }
  }, [code, editable, syncScrollFromTextarea, syncScrollFromPre]);

  const updateActiveLineFromTextarea = useCallback((ta: HTMLTextAreaElement) => {
    const pos = ta.selectionStart ?? 0;
    setActiveLine(computeLineIndex(ta.value, pos));
  }, []);

  const handleCopy = useCallback(async () => {
    let didCopy = false;
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(code);
        didCopy = true;
      } catch {
        didCopy = false;
      }
    }
    if (!didCopy && typeof document !== 'undefined') {
      const helper = document.createElement('textarea');
      helper.value = code;
      helper.setAttribute('readonly', '');
      helper.style.position = 'fixed';
      helper.style.opacity = '0';
      document.body.appendChild(helper);
      helper.select();
      try {
        didCopy = document.execCommand('copy');
      } catch {
        didCopy = false;
      }
      document.body.removeChild(helper);
    }

    if (didCopy) {
      setCopied(true);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        setCopied(false);
        copyTimerRef.current = null;
      }, 1800);
    }
  }, [code]);

  const stageStyle = useMemo<CSSProperties | undefined>(() => {
    if (!maxHeight) return undefined;
    return { '--code-max-height': maxHeight } as CSSProperties;
  }, [maxHeight]);

  return (
    <div
      ref={stageRef}
      className={compact ? 'code-stage code-stage--compact' : 'code-stage'}
      data-spatial={isSpatial ? 'true' : 'false'}
      data-editable={editable ? 'true' : 'false'}
      data-pulse-tone={pulseTone}
      data-theme={theme}
      style={stageStyle}
      onPointerMove={handlePointerMove}
      onPointerLeave={handlePointerLeave}
    >
      <div className="code-stage-frame">
        {!compact ? (
          <div className="code-stage-bg" aria-hidden="true">
            <CodeStage3D
              theme={theme}
              pulse={effectivePulse}
              pulseTone={pulseTone}
              spatial3d={isSpatial}
              pointerRef={pointerRef}
              activeLineRatio={activeLineRatio}
              className="code-stage-bg-canvas"
            />
          </div>
        ) : null}

        {!compact && isSpatial ? (
          <div className="code-stage-sheen" aria-hidden="true" />
        ) : null}

        <div className="code-stage-surface">
          <div className="code-stage-header">
            <div className="code-stage-title-group">
              <span className="code-stage-title">{title}</span>
              {statusText ? (
                <span className="code-stage-status" data-tone={statusTone}>
                  {statusText}
                </span>
              ) : null}
            </div>

            <div className="code-stage-actions">
              {!compact ? (
                <button
                  type="button"
                  className="code-stage-btn"
                  aria-pressed={isSpatial}
                  onClick={() => setSpatialEnabled((prev) => !prev)}
                >
                  {isSpatial ? (
                    <Box size={14} aria-hidden="true" />
                  ) : (
                    <Layers size={14} aria-hidden="true" />
                  )}
                  <span>{isSpatial ? 'Spatial 3D' : 'Flat'}</span>
                </button>
              ) : null}

              {extraActions}

              <button type="button" className="code-stage-btn" onClick={handleCopy}>
                {copied ? (
                  <Check size={14} aria-hidden="true" />
                ) : (
                  <Copy size={14} aria-hidden="true" />
                )}
                <span>{copied ? 'Copied' : 'Copy'}</span>
              </button>
            </div>
          </div>

          <div className="code-stage-viewport">
            <div ref={gutterRef} className="code-stage-gutter" aria-hidden="true">
              <div className="code-stage-gutter-list">
                {lines.map((_, idx) => (
                  <span
                    key={idx}
                    className="code-stage-line-num"
                    data-active={editable && idx === clampedActiveLine ? 'true' : undefined}
                  >
                    {idx + 1}
                  </span>
                ))}
              </div>
            </div>

            <div className="code-stage-code-wrap">
              <pre
                ref={preRef}
                className={
                  editable ? 'code-stage-pre code-stage-pre--editable' : 'code-stage-pre'
                }
                aria-hidden={editable ? 'true' : undefined}
                tabIndex={editable ? undefined : 0}
                aria-label={editable ? undefined : title}
                onScroll={editable ? undefined : syncScrollFromPre}
              >
                <code>
                  {lines.map((tokens, lineIdx) => {
                    const isLast = lineIdx === lines.length - 1;
                    return (
                      <Fragment key={lineIdx}>
                        {tokens.length === 0 && isLast ? '\u200b' : null}
                        {tokens.map((tok, tokIdx) =>
                          tok.type === 'plain' ? (
                            tok.value
                          ) : (
                            <span key={tokIdx} className={`syn-${tok.type}`}>
                              {tok.value}
                            </span>
                          )
                        )}
                        {!isLast ? '\n' : null}
                      </Fragment>
                    );
                  })}
                </code>
              </pre>

              {editable ? (
                <textarea
                  ref={textareaRef}
                  className="code-stage-textarea"
                  value={code}
                  spellCheck={false}
                  autoCapitalize="off"
                  autoComplete="off"
                  autoCorrect="off"
                  aria-label={title}
                  onChange={(event) => {
                    updateActiveLineFromTextarea(event.currentTarget);
                    setLocalPulse((prev) => prev + 1);
                    onChange?.(event.currentTarget.value);
                  }}
                  onClick={(event) => updateActiveLineFromTextarea(event.currentTarget)}
                  onKeyUp={(event) => updateActiveLineFromTextarea(event.currentTarget)}
                  onSelect={(event) => updateActiveLineFromTextarea(event.currentTarget)}
                  onFocus={(event) => updateActiveLineFromTextarea(event.currentTarget)}
                  onScroll={syncScrollFromTextarea}
                />
              ) : null}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

export default CodeEditorStage;
