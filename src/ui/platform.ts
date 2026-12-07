// Platform detection, once. Mac takes Cmd for undo and redo.

const nav = navigator as Navigator & { userAgentData?: { platform?: string } };
export const isMac: boolean = /mac|iphone|ipad/i.test(nav.userAgentData?.platform ?? navigator.platform ?? '');
