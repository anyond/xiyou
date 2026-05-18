import { _decorator, Color, Component, Font, Label, Node, Tween, UITransform, UIOpacity, Vec3, tween } from 'cc';
import { FightHpBarColors } from './FightHpBarColors';

const { ccclass, property } = _decorator;

export type FightDamageFloatKind = 'toHero' | 'toMob';

type AnchorProvider = {
    damageFloatAnchor?: Node | null;
    damageFloatExtraY?: number;
};

/**
 * 挂在**战斗舞台根节点**（与 `FightStageController` 同一节点）。须在预制体或场景中**手动添加**。
 *
 * **行为（主角与小怪相同）**
 * - 数字**不带负号**；在出生世界坐标处**静止**；总时长 `damageFloatLifetimeSec` 后消失，末尾 `fadeOutDurationSec` 秒内用透明度渐隐（填 0 则结束时立刻销毁）。
 * - 同一受击单位（同一 `victim` 节点）在仍有未消失数字时再次受伤：所有未消失数字在舞台本地坐标下**整体上移** `stackShiftPx`（默认 80px），再生成新数字于本次出生点。
 * - 同一单位同时存在的飘字**不超过** `maxFloatsPerVictim`（默认 5）；若新伤害到来时已达上限，**先**按生成顺序对最早的一条取消定时器并渐隐移除（`fadeOutDurationSec` 为 0 时则立刻销毁）。
 *
 * **后续想改位置 / 外观时看哪里**
 * - **本组件**（`FightBattleStage` 根上的 `FightDamageNumbers`）：字号 `fontSize`、字体 `damageFont`、描边、连击上移 `stackShiftPx`、总存活 `damageFloatLifetimeSec`、渐隐 `fadeOutDurationSec`、条数上限 `maxFloatsPerVictim`、无锚点高度 `fallbackWorldOffsetY`、横向抖动 `spawnJitterX`。
 * - **受击根节点上的组件**：`FightHeroStats` / `FightMobRuntime` 的 `damageFloatAnchor`（头顶空子节点）、`damageFloatExtraY`（相对锚点再抬高/压低）。
 *
 * **免费字体**：将 `.ttf` / `.otf`（如 [思源黑体 / Noto Sans SC](https://fonts.google.com/noto/specimen/Noto+Sans+SC)、[Inter](https://fonts.google.com/specimen/Inter)，多为 SIL OFL）拖入工程 `assets/`，在编辑器里做成 **Font** 资源，拖到本组件的 `Damage Font` 即可；留空则用系统默认字体。
 */
@ccclass('FightDamageNumbers')
export class FightDamageNumbers extends Component {
    @property({ tooltip: '飘字 Label 字号；常见 48～72。改大后建议同步微调「Damage Outline Width」与 UITransform 占位（代码按字号自动放大占位）。' })
    fontSize = 60;

    @property({
        tooltip:
            '每条飘字从出现到完全移除的总时长（秒）。前段保持不透明，最后一段做渐隐（见 Fade Out Duration）；期间同单位再受伤会先整体上移旧字。',
    })
    damageFloatLifetimeSec = 1;

    @property({
        tooltip:
            '消失前渐隐时长（秒）。从总时长末尾倒推：不透明展示 = 总时长 − 渐隐；若渐隐 ≥ 总时长则全程渐隐。填 **0** 表示不渐隐、到时立刻销毁。',
    })
    fadeOutDurationSec = 0.25;

    @property({
        type: Font,
        tooltip:
            '自定义 TTF/OTF 字体资源（拖入导入后的 Font）。留空用系统默认字体。免费商用示例：Noto Sans SC、思源黑体、Inter（见文件头注释链接）。',
    })
    damageFont: Font | null = null;

    @property({
        tooltip:
            '描边宽度（Creator Label 描边单位，约对应视觉上的「粗细」）。字号约 60 时 **3～4** 较清晰；过粗会糊、过细对比度不足。',
    })
    damageOutlineWidth = 4;

    @property({ tooltip: '描边颜色；默认纯黑不透明，叠在亮色数字上易读。' })
    damageOutlineColor = new Color(0, 0, 0, 255);

    @property({
        tooltip:
            '同一 victim 出现新伤害时，将该单位当前仍未消失的所有飘字，在舞台根**本地坐标**下沿 Y 正方向平移的像素（约等于上移）。',
    })
    stackShiftPx = 80;

    @property({
        tooltip: '主角受伤（kind === toHero）时数字的主色；默认与 `FightHpBarColors.hpFill` 一致。',
    })
    colorToHero = FightHpBarColors.hpFill.clone();

    @property({
        tooltip: '小怪受伤（kind === toMob）时数字的主色；常与主角色区分以便读场。',
    })
    colorToMob = new Color(255, 214, 92, 255);

    @property({
        tooltip:
            '无「伤害飘字锚点」时：在受击单位根节点 worldPosition 的 Y 上增加本值（像素），作为飘字出生高度。锚点配在 FightHeroStats / FightMobRuntime 上。',
    })
    fallbackWorldOffsetY = 88;

    @property({
        tooltip:
            '飘字出现瞬间在世界 X 上的随机偏移范围 ± 本值（像素）。填 **0** 表示不左右抖。',
    })
    spawnJitterX = 12;

    @property({
        tooltip:
            '同一受击单位身上，同时最多保留这么多条飘字（新伤害生成前计数；已满则按生成顺序从最早一条取消定时器、隐藏并销毁，再叠新字）。',
    })
    maxFloatsPerVictim = 5;

    /** 未销毁的飘字根节点（按生成顺序：前旧后新），按受击单位根节点分组。 */
    private readonly _floatRootsByVictim = new WeakMap<Node, Node[]>();

    private static readonly _expireCbKey = '__fightDamageFloatExpire' as const;

    static tryShow(victim: Node | null, amount: number, kind: FightDamageFloatKind) {
        if (!victim?.isValid || amount <= 0) return;
        let n: Node | null = victim;
        while (n) {
            const host = n.getComponent(FightDamageNumbers);
            if (host) {
                host.spawnAtVictim(victim, amount, kind);
                return;
            }
            n = n.parent;
        }
    }

    spawnAtVictim(victim: Node, amount: number, kind: FightDamageFloatKind) {
        if (!this.node.isValid || !victim.isValid) return;

        this.bumpActiveFloatsForVictim(victim);
        this.pruneInvalidFloatRoots(victim);
        this.evictExcessOldestFloats(victim);

        const floatRoot = new Node('FightDamageFloat');
        floatRoot.layer = victim.layer;
        this.node.addChild(floatRoot);

        const fs = Math.max(8, Math.floor(this.fontSize));
        const ui = floatRoot.addComponent(UITransform);
        const boxW = Math.max(200, Math.ceil(fs * 3.2));
        const boxH = Math.max(48, Math.ceil(fs * 1.35));
        ui.setContentSize(boxW, boxH);
        ui.anchorX = 0.5;
        ui.anchorY = 0.5;

        const lab = floatRoot.addComponent(Label);
        lab.string = `${Math.floor(amount)}`;
        lab.fontSize = fs;
        lab.lineHeight = fs + 4;
        lab.isBold = true;
        lab.horizontalAlign = Label.HorizontalAlign.CENTER;
        lab.verticalAlign = Label.VerticalAlign.CENTER;
        if (this.damageFont) {
            lab.font = this.damageFont;
            lab.useSystemFont = false;
        }
        lab.color = kind === 'toHero' ? this.colorToHero.clone() : this.colorToMob.clone();
        lab.enableOutline = true;
        lab.outlineColor = this.damageOutlineColor.clone();
        lab.outlineWidth = Math.max(0, this.damageOutlineWidth);
        lab.cacheMode = Label.CacheMode.NONE;

        const base = FightDamageNumbers.resolveFloatWorldOrigin(victim, this.fallbackWorldOffsetY);
        const jx = this.spawnJitterX > 0 ? (Math.random() * 2 - 1) * this.spawnJitterX : 0;
        floatRoot.setWorldPosition(base.x + jx, base.y, base.z);

        floatRoot.setSiblingIndex(this.node.children.length - 1);

        const uiOp = floatRoot.addComponent(UIOpacity);
        uiOp.opacity = 255;

        this.trackFloatRoot(victim, floatRoot);

        const life = Math.max(0.05, this.damageFloatLifetimeSec);
        const fade = Math.max(0, this.fadeOutDurationSec);
        const onExpire = () => {
            this.beginFloatRemoval(victim, floatRoot, fade, life);
        };
        (floatRoot as Node & { [FightDamageNumbers._expireCbKey]?: () => void })[FightDamageNumbers._expireCbKey] =
            onExpire;
        const delayUntilFade = fade <= 0.001 ? life : Math.max(0, life - fade);
        this.scheduleOnce(onExpire, delayUntilFade);
    }

    private bumpActiveFloatsForVictim(victim: Node) {
        const roots = this._floatRootsByVictim.get(victim);
        if (!roots?.length) return;
        const dy = this.stackShiftPx;
        for (let i = roots.length - 1; i >= 0; i--) {
            const r = roots[i];
            if (!r?.isValid) {
                roots.splice(i, 1);
                continue;
            }
            const p = r.position;
            r.setPosition(p.x, p.y + dy, p.z);
        }
    }

    private trackFloatRoot(victim: Node, floatRoot: Node) {
        let roots = this._floatRootsByVictim.get(victim);
        if (!roots) {
            roots = [];
            this._floatRootsByVictim.set(victim, roots);
        }
        roots.push(floatRoot);
    }

    /**
     * 定时器到期：先渐隐再销毁；`fadeConfigured` 为 Inspector 上的渐隐秒数，`life` 为总时长（用于总时长 < 渐隐时缩短渐隐段）。
     */
    private beginFloatRemoval(victim: Node, floatRoot: Node, fadeConfigured: number, life: number) {
        if (!floatRoot.isValid) return;
        this.clearFloatExpireSchedule(floatRoot);
        if (fadeConfigured <= 0.001) {
            this.finalRemoveFloat(victim, floatRoot);
            return;
        }
        const fadeActual = Math.min(fadeConfigured, life);
        this.runFadeOutThenDestroy(victim, floatRoot, Math.max(0.02, fadeActual));
    }

    private runFadeOutThenDestroy(victim: Node, floatRoot: Node, durationSec: number) {
        if (!floatRoot.isValid) return;
        Tween.stopAllByTarget(floatRoot);
        let uiOp = floatRoot.getComponent(UIOpacity);
        if (!uiOp) uiOp = floatRoot.addComponent(UIOpacity);
        uiOp.opacity = Math.min(255, uiOp.opacity);

        tween(uiOp)
            .to(durationSec, { opacity: 0 }, { easing: 'sineIn' })
            .call(() => {
                if (floatRoot.isValid) this.finalRemoveFloat(victim, floatRoot);
            })
            .start();
    }

    private finalRemoveFloat(victim: Node, floatRoot: Node) {
        const roots = this._floatRootsByVictim.get(victim);
        if (roots) {
            const idx = roots.indexOf(floatRoot);
            if (idx >= 0) roots.splice(idx, 1);
        }
        this.clearFloatExpireSchedule(floatRoot);
        Tween.stopAllByTarget(floatRoot);
        if (floatRoot.isValid) floatRoot.destroy();
    }

    private pruneInvalidFloatRoots(victim: Node) {
        const roots = this._floatRootsByVictim.get(victim);
        if (!roots?.length) return;
        for (let i = roots.length - 1; i >= 0; i--) {
            if (!roots[i]?.isValid) roots.splice(i, 1);
        }
    }

    /** 已有条数 ≥ max 时，从最早开始移除，直到能再容纳一条新飘字。 */
    private evictExcessOldestFloats(victim: Node) {
        const max = Math.max(1, Math.floor(this.maxFloatsPerVictim));
        const roots = this._floatRootsByVictim.get(victim);
        if (!roots?.length) return;
        while (roots.length >= max) {
            const oldest = roots.shift();
            if (!oldest?.isValid) continue;
            this.clearFloatExpireSchedule(oldest);
            const fade = Math.max(0, this.fadeOutDurationSec);
            if (fade <= 0.001) {
                Tween.stopAllByTarget(oldest);
                if (oldest.isValid) oldest.destroy();
                continue;
            }
            this.runFadeOutThenDestroy(victim, oldest, Math.max(0.02, fade));
        }
    }

    private clearFloatExpireSchedule(floatRoot: Node) {
        const cb = (floatRoot as Node & { [typeof FightDamageNumbers._expireCbKey]?: () => void })[
            FightDamageNumbers._expireCbKey
        ];
        if (cb) this.unschedule(cb);
        delete (floatRoot as Node & { [typeof FightDamageNumbers._expireCbKey]?: () => void })[
            FightDamageNumbers._expireCbKey
        ];
        Tween.stopAllByTarget(floatRoot);
    }

    /** 有锚点用锚点；否则受击根节点世界坐标 + fallbackY */
    private static resolveFloatWorldOrigin(victim: Node, fallbackY: number): Vec3 {
        for (const cls of ['FightHeroStats', 'FightMobRuntime'] as const) {
            const comp = victim.getComponent(cls) as AnchorProvider | null;
            if (!comp) continue;
            const extra = typeof comp.damageFloatExtraY === 'number' ? comp.damageFloatExtraY : 0;
            const an = comp.damageFloatAnchor;
            if (an?.isValid) {
                const p = an.worldPosition;
                return new Vec3(p.x, p.y + extra, p.z);
            }
        }
        const w = victim.worldPosition;
        return new Vec3(w.x, w.y + fallbackY, w.z);
    }
}
