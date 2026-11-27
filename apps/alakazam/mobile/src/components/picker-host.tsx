import { type PickerChannel, type PickRequest } from '@/src/state/picker-channel';
import { type ComponentType } from 'react';
import { useObservable } from 'react-rx';

/**
 * Shows a picker whenever something asks for it with the channel's `pick` (see `pickerChannel`), and answers the request. A host is
 * mounted once, at the root of the app, so the editor, the plugin editor and a plugin's control all open the same picker.
 */
export function PickerHost<Options, Result>({
  channel,
  Dialog,
}: {
  channel: PickerChannel<Options, Result>;
  Dialog: ComponentType<{ request: PickRequest<Options, Result>; onDone: (result: Result | null) => void }>;
}) {
  const request = useObservable(channel.request$, channel.request.value);
  // A new request is a new picker, so it starts from what it was asked with and not from the one before.
  return request ? <Dialog key={request.id} request={request} onDone={channel.finish} /> : null;
}
