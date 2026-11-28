import { pickerChannel } from '@/src/state/picker-channel';

/**
 * Two small dialogs any part of the app can open and await, a plugin included (`app.dialogs`): one asks for a line of text, the other offers
 * a few choices. Their hosts are mounted once, in `App`, like the color picker's.
 */

/** What the text dialog asks. */
export type AskTextOptions = {
  /** The question, like "What do you want to do?". */
  title: string;
  /** A hint shown in the empty field, like an example answer. */
  placeholder?: string;
  /** What the button that answers says; "OK" when not given. */
  button?: string;
  /** The text the field starts with. */
  value?: string;
};

/** What the choice dialog offers. */
export type AskChoiceOptions = {
  title: string;
  /** A line under the title, saying why it asks. */
  message?: string;
  /** The choices, as a person reads them, in order. */
  choices: string[];
};

/** The text dialog: answers with what was typed (trimmed, never empty), or `null` when the person cancels. */
export const askTextDialog = pickerChannel<AskTextOptions, string>();
/** The choice dialog: answers with the place of the choice in `choices`, or `null` when the person cancels. */
export const askChoiceDialog = pickerChannel<AskChoiceOptions, number>();
