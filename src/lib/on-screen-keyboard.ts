export enum KeyboardMode {
  Numeric = "numeric",
  Text = "text",
}

// From this width the digits of the text keyboard fit in a pad next to the letters
export const DIGIT_PAD_MIN_WIDTH_PX = 1100;

// The rows of keys of each mode, their spacing and the padding and border around them
export const ON_SCREEN_KEYBOARD_HEIGHTS_PX: Record<KeyboardMode, number> = {
  [KeyboardMode.Numeric]: 260,
  [KeyboardMode.Text]: 320,
};
