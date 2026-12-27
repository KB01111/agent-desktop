import cloud from '@phosphor-icons/core/assets/regular/cloud.svg?raw';
import more from '@phosphor-icons/core/assets/regular/dots-three-circle.svg?raw';
import trash from '@phosphor-icons/core/assets/regular/trash.svg?raw';
import code from '@phosphor-icons/core/assets/regular/code.svg?raw';
import books from '@phosphor-icons/core/assets/regular/books.svg?raw';
import bookmark from '@phosphor-icons/core/assets/regular/bookmark-simple.svg?raw';
import note from '@phosphor-icons/core/assets/regular/file-text.svg?raw';
import promptIcon from '@phosphor-icons/core/assets/regular/text-t.svg?raw';
import pen from '@phosphor-icons/core/assets/regular/note-pencil.svg?raw';
import sidebar from '@phosphor-icons/core/assets/regular/sidebar-simple.svg?raw';
import search from '@phosphor-icons/core/assets/regular/magnifying-glass.svg?raw';
import pin from '@phosphor-icons/core/assets/regular/push-pin.svg?raw';
import pinned from '@phosphor-icons/core/assets/fill/push-pin-fill.svg?raw';
import attach from '@phosphor-icons/core/assets/bold/plus-bold.svg?raw';
import accounts from '@phosphor-icons/core/assets/regular/gear-six.svg?raw';
import moon from '@phosphor-icons/core/assets/regular/moon.svg?raw';
import sun from '@phosphor-icons/core/assets/regular/sun.svg?raw';
import close from '@phosphor-icons/core/assets/regular/x.svg?raw';
import arrow from '@phosphor-icons/core/assets/bold/arrow-up-bold.svg?raw';
import copy from '@phosphor-icons/core/assets/regular/copy.svg?raw';
import dot from '@phosphor-icons/core/assets/fill/circles-three-fill.svg?raw';
import muse from '@phosphor-icons/core/assets/fill/sparkle-fill.svg?raw';
import local from '@phosphor-icons/core/assets/regular/desktop.svg?raw';
import minimize from '@phosphor-icons/core/assets/regular/minus.svg?raw';
import maximize from '@phosphor-icons/core/assets/regular/square.svg?raw';
import stop from '@phosphor-icons/core/assets/fill/stop-fill.svg?raw';
import mail from '@phosphor-icons/core/assets/regular/envelope-simple.svg?raw';
import edit from '@phosphor-icons/core/assets/regular/pencil-simple.svg?raw';
import retry from '@phosphor-icons/core/assets/regular/arrows-clockwise.svg?raw';
import download from '@phosphor-icons/core/assets/regular/download-simple.svg?raw';
import layers from '@phosphor-icons/core/assets/regular/stack.svg?raw';
import caret from '@phosphor-icons/core/assets/regular/caret-down.svg?raw';
import tick from '@phosphor-icons/core/assets/bold/check-bold.svg?raw';
import bolt from '@phosphor-icons/core/assets/regular/lightning.svg?raw';
import sliders from '@phosphor-icons/core/assets/regular/sliders-horizontal.svg?raw';
import cube from '@phosphor-icons/core/assets/regular/cube.svg?raw';

// The Helios mark uses the same center and inset on both sides at every icon size.
const pi = `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64">
  <rect x="0" y="0" width="64" height="64" rx="16" fill="#0B2C35"/>
  <g fill="#60E9EC">
    <path d="M10 13a5 5 0 0 1 10 0v9q-7 10 0 20v9a5 5 0 0 1-10 0Z"/>
    <path d="M54 13a5 5 0 0 0-10 0v9q7 10 0 20v9a5 5 0 0 0 10 0Z"/>
    <circle cx="32" cy="32" r="10.5"/>
  </g>
</svg>`;
const icons = {
  more,
  trash,
  code,
  download,
  layers,
  caret,
  tick,
  bolt,
  sliders,
  cube,
  cloud,
  pi,
  books,
  bookmark,
  note,
  promptIcon,
  pen,
  sidebar,
  search,
  pin,
  pinned,
  attach,
  accounts,
  moon,
  sun,
  close,
  arrow,
  copy,
  dot,
  muse,
  local,
  minimize,
  maximize,
  restore: copy,
  stop,
  mail,
  edit,
  brand: pi,
  retry,
};
export type Glyph = keyof typeof icons;
export function Icon({
  name,
  color = '#c8c9c4',
  size = 20,
}: {
  name: Glyph;
  color?: string;
  size?: number;
}) {
  return (
    <svg
      accessibility-element={false}
      style={{ width: size + 'px', height: size + 'px', flexShrink: 0 }}
      content={icons[name].replace('currentColor', color)}
    />
  );
}

export function DeskArt({ muse, dark }: { muse: boolean; dark: boolean }) {
  const ink = dark ? '#dedede' : '#303a3a',
    paper = dark ? '#343434' : '#fffaf0',
    accent = dark ? '#285a9e' : muse ? '#ae90c6' : '#78ad99',
    gold = '#e6ac66';
  const lamp = `<path fill="${gold}" stroke="none" opacity=".23" d="M92 46l36 6 39 61H85z"/>
 <path d="M44 114L26 63l51-36 19 8M50 114L32 65l46-32 17 7"/>
 <circle cx="29" cy="64" r="5" fill="${gold}"/><circle cx="77" cy="30" r="5" fill="${ink}"/>
 <path fill="${accent}" d="M25 117q4-13 22-13t21 13z"/>
 <g transform="rotate(-23 105 40)"><circle cx="105" cy="52" r="9" fill="${gold}"/><path fill="${accent}" d="M82 49q3-18 17-21v-8h12v8q14 4 17 21z"/><path d="M91 43q3-7 8-8"/></g>
 <path fill="${paper}" d="M186 87h30l-3 24q-10 12-24 0zM216 91q17-1 9 10l-10 3"/><path d="M198 79c-10-10 7-10 0-19m8 16q-4-6 1-11"/>
 <path d="M235 116h31M242 111h20M244 107h21" />`;
  const quill = `<path fill="${accent}" d="M197 96Q184 30 264 9l-12 30-17 10 13-1q-11 32-51 48Z"/><path d="M190 108q22-52 62-88m-36 46 3-23m4 13 19-17"/>
 <path fill="${ink}" d="M180 94h22l-2 7 9 6v10h-36v-10l9-6Z"/><path stroke="${paper}" d="M181 112v-3l5-3"/>
 <path fill="${accent}" d="M20 104h63v13H20q-11-7 0-13Z"/><path fill="${paper}" d="M27 89h62v15H27q-12-8 0-15Z"/><path d="M35 94h42m-42 5h30M24 111h31"/>
 <path fill="${gold}" d="M49 85q-13-6-10-17h24q2 11-9 17Zm14-15q13-2 5 7h-5"/><path d="M47 61q-7-7 2-14m5 13q6-5 0-9"/>`;
  return (
    <svg
      className="deskArt"
      content={`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 280 140">
 <g stroke="${ink}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" fill="none">
 <circle stroke="none" fill="${accent}" opacity=".16" cx="139" cy="72" r="60"/>
 <path d="M9 118h259m-232 6h91m38 0h67m-107 5h26"/>
 ${muse ? quill : lamp}
 <path fill="${paper}" d="M74 116l13-25h76l18 25-57 3Z"/>
 <path fill="${paper}" d="M76 112l15-28q30-3 39 5 17-9 36-4l14 27q-26-5-51 4-22-9-53-4Z"/>
 <path d="M130 89l-1 27m-34-25 23 2m-26 4 20 1m-21 5 28 1m21-11 19-3m-18 9 22-3m-22 8 14-2"/>
 <path fill="${gold}" d="M155 44q1 10 10 11-9 1-10 10-1-9-10-10 9-1 10-11Zm-20 21v9m-4-5h8m33-37v11m-5-6h10"/>
 </g></svg>`}
    />
  );
}
