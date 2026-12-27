import { useState, useEffect } from '@lynx-js/react';
import type { InputProps, TextAreaProps } from '@lynx-js/types';

let sequence = 0;
// Windows Clay ignores default-value. Seed once per mount, with an ID that can't target
// a later draft if the user switches conversations before the native call arrives.
function useInitialValue(value?: string) {
  const [id] = useState(() => 'desk-field-' + ++sequence);
  useEffect(() => {
    if (!value) return;
    lynx
      .createSelectorQuery()
      .select('#' + id)
      .invoke({
        method: 'setValue',
        params: { value },
      })
      .exec();
  }, []);
  return id;
}

export function NativeInput({ 'default-value': initial, ...props }: InputProps) {
  const id = useInitialValue(initial);
  return <input {...props} id={id} />;
}

export function NativeText({ 'default-value': initial, ...props }: TextAreaProps) {
  const id = useInitialValue(initial);
  return <textarea {...props} id={id} />;
}
