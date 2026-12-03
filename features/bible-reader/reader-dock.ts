import { makeMutable } from "react-native-reanimated";

/**
 * Shared hide progress for the bottom tab dock, mirrored from the Bible
 * reader header motion. 0 means the dock is fully shown, 1 fully hidden.
 * The dock reads this value directly so both menus move together.
 */
export const readerDockProgress = makeMutable(0);
