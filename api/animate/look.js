/* 動畫製作的「從圖片建立角色」（POST /api/animate/look）。只開放給登入且未停用的 Claude Flow 使用者。 */
import { toVercelHandler } from '../_lib/adapter.js';
import { animateLookHandler } from '../_lib/animate-look.js';

export default toVercelHandler((input, env, ctx) => animateLookHandler(input, env, ctx));
