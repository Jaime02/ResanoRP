import { ArrowBigUpIcon, DeleteIcon } from "lucide-react";
import { useEffect, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";

import { Button } from "@/components/ui/button";
import { UserMode, useAppContext } from "@/contexts/app-context";
import { DIGIT_PAD_MIN_WIDTH_PX, KeyboardMode, ON_SCREEN_KEYBOARD_HEIGHTS_PX } from "@/lib/on-screen-keyboard";
import { ON_SCREEN_KEYBOARD_TEST_ID } from "@/lib/test-ids";
import { cn } from "@/lib/utils";
import { BACKSPACE_LABEL, SHIFT_LABEL, SPACE_LABEL } from "@/messages/common";

// The dialogs and the app layout shrink by this variable to stay above the keyboard
const KEYBOARD_HEIGHT_CSS_VARIABLE = "--keyboard-height";

const BACKSPACE_KEY = "Backspace";
const SHIFT_KEY = "Shift";
const SPACE_KEY = " ";

const KEY_ROWS: Record<KeyboardMode, Array<Array<string>>> = {
  [KeyboardMode.Numeric]: [["1", "2", "3", BACKSPACE_KEY], ["4", "5", "6", "-"], ["7", "8", "9", ","], ["0"]],
  [KeyboardMode.Text]: [
    "1234567890".split(""),
    "qwertyuiop".split(""),
    "asdfghjklñ".split(""),
    [SHIFT_KEY, ..."zxcvbnm".split(""), BACKSPACE_KEY],
    ["-", "/", "(", ")", SPACE_KEY, ".", ",", "Ø"],
  ],
};

const DIGIT_PAD_ROWS = [["1", "2", "3"], ["4", "5", "6"], ["7", "8", "9"], ["0"]];
const DIGIT_PAD_MEDIA_QUERY = `(min-width: ${DIGIT_PAD_MIN_WIDTH_PX}px)`;

// The wide keys make their rows of the text keyboard as wide as the rows of ten keys
const SPECIAL_KEYS: Partial<Record<string, { label: string; content?: React.ReactNode; className: string }>> = {
  [BACKSPACE_KEY]: { className: "w-25", content: <DeleteIcon />, label: BACKSPACE_LABEL },
  [SHIFT_KEY]: { className: "w-25", content: <ArrowBigUpIcon />, label: SHIFT_LABEL },
  [SPACE_KEY]: { className: "w-52", label: SPACE_LABEL },
};

const TYPEABLE_INPUT_TYPES = new Set(["text", "search", "password"]);

function getKeyboardMode(element: Element | null) {
  const isTypeable =
    (element instanceof HTMLTextAreaElement ||
      (element instanceof HTMLInputElement && TYPEABLE_INPUT_TYPES.has(element.type))) &&
    !element.readOnly &&
    !element.disabled;
  if (!isTypeable) return null;
  return element.inputMode === "numeric" || element.inputMode === "decimal" ? KeyboardMode.Numeric : KeyboardMode.Text;
}

function subscribeToDigitPadFit(onChange: () => void) {
  const query = window.matchMedia(DIGIT_PAD_MEDIA_QUERY);
  query.addEventListener("change", onChange);
  return () => query.removeEventListener("change", onChange);
}

export function OnScreenKeyboard() {
  const { userMode } = useAppContext();
  return userMode === UserMode.Machine ? <Keyboard /> : null;
}

function Keyboard() {
  const [mode, setMode] = useState<KeyboardMode | null>(null);
  // The mode outlives the closing, so the keys stay while the keyboard slides out
  const [isOpen, setIsOpen] = useState(false);
  const [isShifted, setIsShifted] = useState(false);
  // React moves the children of a portal into <html> to <body>, so the keyboard needs its own element outside of it
  const [container] = useState(() => (typeof document === "undefined" ? null : document.createElement("div")));
  const isDigitPadFitting = useSyncExternalStore(
    subscribeToDigitPadFit,
    () => window.matchMedia(DIGIT_PAD_MEDIA_QUERY).matches,
    () => false,
  );
  const hasDigitPad = mode === KeyboardMode.Text && isDigitPadFitting;
  // With the digits aside, the text keyboard has as many rows as the numeric one
  const height = mode === null ? null : ON_SCREEN_KEYBOARD_HEIGHTS_PX[hasDigitPad ? KeyboardMode.Numeric : mode];

  useEffect(() => {
    if (container === null) return;
    document.documentElement.append(container);
    return () => container.remove();
  }, [container]);

  useEffect(() => {
    const show = () => {
      const focusedMode = getKeyboardMode(document.activeElement);
      if (focusedMode === null) return;
      setMode(focusedMode);
      setIsOpen(true);
    };
    const showOrHide = () => {
      show();
      if (getKeyboardMode(document.activeElement) === null) setIsOpen(false);
    };
    // A press hides on its click and not as it moves the focus, or the layout would move the pressed button away before
    // the click. The app also moves the focus by itself, with no click to follow
    let isPressing = false;
    const onPointerDown = () => {
      isPressing = true;
    };
    const onFocusIn = () => (isPressing ? show() : showOrHide());
    const onClick = () => {
      isPressing = false;
      showOrHide();
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    document.addEventListener("focusin", onFocusIn);
    document.addEventListener("click", onClick, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown, true);
      document.removeEventListener("focusin", onFocusIn);
      document.removeEventListener("click", onClick, true);
    };
  }, []);

  useEffect(() => {
    if (!isOpen || height === null) return;
    const { style } = document.documentElement;
    style.setProperty(KEYBOARD_HEIGHT_CSS_VARIABLE, `${height}px`);
    document.activeElement?.scrollIntoView({ block: "nearest" });
    return () => {
      style.removeProperty(KEYBOARD_HEIGHT_CSS_VARIABLE);
    };
  }, [isOpen, height]);

  if (mode === null || height === null || container === null) return null;

  // The first row of the text keyboard holds the digits
  const blocks = hasDigitPad ? [KEY_ROWS[mode].slice(1), DIGIT_PAD_ROWS] : [KEY_ROWS[mode]];

  const pressKey = (key: string) => {
    if (key === SHIFT_KEY) {
      setIsShifted((current) => !current);
      return;
    }
    // shortcut: execCommand is deprecated, replace it if a browser drops it. It keeps the caret and React sees the change
    document.execCommand(
      key === BACKSPACE_KEY ? "delete" : "insertText",
      false,
      isShifted ? key.toLocaleUpperCase() : key,
    );
  };

  // Outside of <body>, Base UI never counts a press as outside of an open dialog or popup, so it does not close them
  return createPortal(
    // Preventing the default keeps the focus, and the caret, in the field being typed into
    <div
      data-testid={ON_SCREEN_KEYBOARD_TEST_ID}
      data-mode={mode}
      data-digit-pad={hasDigitPad}
      className={cn(
        "fixed inset-x-0 bottom-0 z-100 flex items-center justify-center gap-8 border-t border-border bg-muted select-none",
        "transition-[translate,visibility] duration-200 starting:translate-y-full",
        !isOpen && "pointer-events-none invisible translate-y-full",
      )}
      style={{ height }}
      onMouseDown={(e) => e.preventDefault()}
    >
      {blocks.map((rows) => (
        <div key={rows[0].join("")} className="flex flex-col items-center gap-2">
          {rows.map((row) => (
            <div
              key={row.join("")}
              // Padding as wide as a key and its gap puts the lone 0 of the number pad under the 8
              className={cn("flex justify-center gap-2", mode === KeyboardMode.Numeric && row.length === 1 && "pr-18")}
            >
              {row.map((key) => {
                const specialKey = SPECIAL_KEYS[key];
                // The number pad is a grid, so none of its keys is wider than the others
                const width = (mode === KeyboardMode.Text ? specialKey?.className : undefined) ?? "w-16";
                return (
                  <Button
                    key={key}
                    variant={key === SHIFT_KEY && isShifted ? "default" : "outline"}
                    className={`h-13 justify-center text-3xl leading-normal font-bold ${width}`}
                    aria-label={specialKey?.label}
                    aria-pressed={key === SHIFT_KEY ? isShifted : undefined}
                    onClick={() => pressKey(key)}
                  >
                    {specialKey ? specialKey.content : isShifted ? key.toLocaleUpperCase() : key}
                  </Button>
                );
              })}
            </div>
          ))}
        </div>
      ))}
    </div>,
    container,
  );
}
