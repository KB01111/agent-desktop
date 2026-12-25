// Adapted from @lynx-js/create-lynxtron 0.0.35 (Apache-2.0).
// No global Node primitives or host capabilities are exposed to CEF pages.
import { contextBridge } from '@lynx-js/lynxtron/context-bridge';
contextBridge.exposeInLynxBTS({});
