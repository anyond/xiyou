import { JsonAsset, resources } from 'cc';
import { installFightCombatConfig, type FightCombatConfigJson } from './FightStatTables';

const CONFIG_PATH = 'config/fight/fight_combat_config';

let _configLoadDone = false;
let _configLoadPromise: Promise<void> | null = null;

/**
 * 从 `resources/config/fight/fight_combat_config` 加载 JsonAsset 并写入全局倍率/原型表。
 * 失败时保留代码内默认值，仍 resolve，避免阻塞进战斗。
 */
export function ensureFightCombatConfigLoaded(): Promise<void> {
    if (_configLoadDone) return Promise.resolve();
    if (_configLoadPromise) return _configLoadPromise;
    _configLoadPromise = new Promise((resolve) => {
        resources.load(CONFIG_PATH, JsonAsset, (err, asset) => {
            _configLoadPromise = null;
            _configLoadDone = true;
            if (err || !asset?.json) {
                console.warn('[FightCombatConfig] load failed, using built-in defaults:', err?.message ?? err);
                resolve();
                return;
            }
            try {
                installFightCombatConfig(asset.json as FightCombatConfigJson);
            } catch (e) {
                console.warn('[FightCombatConfig] parse error, using built-in defaults:', e);
            }
            resolve();
        });
    });
    return _configLoadPromise;
}
