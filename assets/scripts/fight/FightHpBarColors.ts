import { Color } from 'cc';

/**
 * 战斗血条统一色板：怪物横条、主角竖条、扣血「预览层」共用一套数值，避免各 prefab 各调一串相近色。
 *
 * - **hpFill**：当前血量，略偏冷的猩红。
 * - **hpLossPreview**：即将被扣掉的段，**淡米黄/羊皮纸色**（参考横条 UI：贴在红血右侧，勿与 MP 金黄混淆）。
 * - **hpSlot**：血槽底色。
 * - **mpFill / mpSlot**：能量（MP）条为**金黄系**，槽为略深的暖褐。
 */
export const FightHpBarColors = {
    hpFill: new Color(214, 48, 52, 255),
    /** 淡米黄 #F2DAAC（预扣段）；比 mpFill 更浅、更灰，贴在红血旁 */
    hpLossPreview: new Color(242, 218, 172, 255),
    hpSlot: new Color(46, 42, 45, 255),
    mpFill: new Color(255, 214, 96, 255),
    mpSlot: new Color(52, 44, 28, 255),
} as const;
