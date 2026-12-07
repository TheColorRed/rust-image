import { app, setAiPendingNotice } from '@alakazam/sdk';
import assistant, { stepsOf, useMatch } from './assistant';

/**
 * The Ask button in the editor's top bar: asks what the person wants to do, splits it into steps ("increase the brightness by 20% then
 * decrease the contrast by 10%" is two), and for each, in order, the assistant finds the tool and sets it, one step to undo each. When it
 * cannot tell which tool a step means, it offers the best few to pick from, and the one picked is set from what was asked; cancelling
 * stops there, with the steps before kept.
 */
export default async function ask(): Promise<void> {
  const text = await app.dialogs.text({
    title: 'What do you want to do?',
    placeholder: 'Make it brighter, or a gradient from red to blue',
    button: 'Go',
  });
  if (!text) return;

  // Finding a tool can take a moment (the first time, the text model loads and learns every tool's assistant phrases) and reading the settings
  // asks the server, so the app's AI bar shows at once and its notice says what is being done while it works.
  const working = <T>(subText: string, detail: string, work: () => Promise<T>): Promise<T> => {
    setAiPendingNotice({ text: 'Working on it', subText, detail });
    return app.ai.withProgress('assistant', work).finally(() => setAiPendingNotice(null));
  };

  const steps = await working('Reading what you asked.', text, () => stepsOf(text));
  for (const [index, step] of steps.entries()) {
    const which = steps.length > 1 ? `Step ${index + 1} of ${steps.length}: ` : '';
    const answer = await working(`${which}Finding the tool for it.`, step, () => assistant(step));
    // Set, or no tool to offer at all (every tool is ranked, so only when none has assistant phrases).
    if (answer.applied) continue;
    if (answer.matches.length === 0) return;
    // No tool does it (making someone older, answering a question): the photo is left as it is, and the closest tools are only offered,
    // in case the person meant one of them.
    const picked = await app.dialogs.choose(
      answer.unsupported
        ? {
            title: steps.length > 1 ? `I can't do "${step}" yet` : "I can't do that yet",
            message: 'None of the tools does that. Did you mean one of these?',
            choices: answer.matches.map(match => match.label),
          }
        : {
            title: steps.length > 1 ? `Which one did you mean for "${step}"?` : 'Which one did you mean?',
            choices: answer.matches.map(match => match.label),
          },
    );
    if (picked === null) return;
    const match = answer.matches[picked];
    await working(`${which}Setting ${match.label}.`, step, () => useMatch(match.key, step));
  }
}
