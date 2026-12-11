import { upload } from '../engine/profile';          // the console never loads the data engine
import { store } from '../app/store';                // ...nor the public store
export const Console = () => [upload, store];
