import { useState, useEffect, useRef } from '@lynx-js/react';
import type { InputProps, TextAreaProps } from '@lynx-js/types';
import { Icon } from './DeskArt';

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

export function SearchField({ value, change, label, color, rail = false }: {
  value: string;
  change: (text: string) => void;
  label: string;
  color: string;
  rail?: boolean;
}) {
  const id = useInitialValue(value);
  const [focused, focus] = useState(false);
  const typed = useRef(value);
  // A library import can also reset the filter without remounting this field.
  useEffect(() => {
    if (value !== '' || !typed.current) return;
    typed.current = '';
    lynx.createSelectorQuery().select('#' + id).invoke({
      method: 'setValue',
      params: { value: '' },
    }).exec();
  }, [value, id]);
  return (
    <view className={'row ' + (rail ? 'searchBox' : 'librarySearch') + (focused ? ' searchFocused' : '')}>
      <Icon name="search" color={color} size={18} />
      <input
        id={id}
        className={rail ? 'search grow' : 'grow libraryQuery'}
        placeholder={label}
        accessibility-label={label}
        bindfocus={() => focus(true)}
        bindblur={() => focus(false)}
        bindinput={(e) => {
          typed.current = e.detail.value;
          change(e.detail.value);
        }}
      />
      {!!value && (
        <view className="control clearSearch" accessibility-role="button"
          accessibility-label="Clear search" bindtap={() => change('')}>
          <Icon name="close" color={color} size={15} />
        </view>
      )}
    </view>
  );
}

export function NativeText({ 'default-value': initial, ...props }: TextAreaProps) {
  const id = useInitialValue(initial);
  return <textarea {...props} id={id} />;
}

// Clay draws textarea text against the native control's edge. Keep the
// padding and focus outline on a surrounding view instead.
export function FramedText(props: Omit<TextAreaProps, 'bindfocus' | 'bindblur'>) {
  const [focused, focus] = useState(false);
  return (
    <view className={focused ? 'editorFrame focused' : 'editorFrame'}>
      <NativeText {...props} bindfocus={() => focus(true)} bindblur={() => focus(false)} />
    </view>
  );
}
