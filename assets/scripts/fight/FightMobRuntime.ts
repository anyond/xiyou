import { _decorator, Component, Enum, Node } from 'cc';
import { FightDamageNumbers } from './FightDamageNumbers';
import { FightMobDeathPresentation } from './FightMobDeathPresentation';
import { FightMobHpBar } from './FightMobHpBar';
import { hpPreviewLog } from './FightHpPreviewLog';
import { FightMobTier, fightLevelMul, fightTierMul } from './FightStatTables';

const { ccclass, property } = _decorator;

/** 小怪 HP 归零时在本节点上派发（便于 Director / 清波） */
export const FIGHT_MOB_DIED_EVENT = 'fight-mob-died';

export type FightMobDiedPayload = { mob: Node };

/**
 * 挂在小怪根节点：等级、档位、基础攻防血 → 套用 L×T，驱动血条比例。
 * 击杀事件：由 `takeDamage` 将 HP 扣至 0 时派发 `FIGHT_MOB_DIED_EVENT`。
 */
@ccclass('FightMobRuntime')
export class FightMobRuntime extends Component {
    @property({ tooltip: '等级（≥1）' })
    level = 1;

    @property({ type: Enum(FightMobTier), tooltip: '档位' })
    tier = FightMobTier.Normal;

    @property({ tooltip: '基础最大生命（未乘 L、T）' })
    baseMaxHp = 100;

    @property({ tooltip: '基础攻击（未乘 L、T）' })
    baseAtk = 10;

    @property({ tooltip: '血条基础名称（在预制体里填「小妖」本名；精英/勇士的「精英·」「勇士·」由 FightMobHpBar 代码拼接）' })
    baseDisplayName = '';

    @property({ type: Node, tooltip: '血条节点，留空则查找子节点 HpBar' })
    hpBarNode: Node | null = null;

    @property({
        type: Node,
        tooltip:
            '伤害飘字锚点：空子节点放在头顶后拖入；留空则用战斗根上 FightDamageNumbers 的「未锚点上移」',
    })
    damageFloatAnchor: Node | null = null;

    @property({ tooltip: '有锚点时：在锚点世界 Y 上再往上加的像素' })
    damageFloatExtraY = 10;

    private _maxHp = 0;
    private _atk = 0;
    private _currentHp = 0;

    get maxHp(): number {
        return this._maxHp;
    }

    get atk(): number {
        return this._atk;
    }

    get currentHp(): number {
        return this._currentHp;
    }

    get isDead(): boolean {
        return this._currentHp <= 0;
    }

    onLoad() {
        this.applyStats(true);
    }

    /**
     * 由关卡 / 波次配置等级与档位，并重算面板。
     * @param resetHpToFull 是否回满血（刷怪时为 true）
     */
    configure(level: number, tier: FightMobTier, resetHpToFull: boolean) {
        this.level = Math.max(1, Math.floor(level));
        this.tier = tier;
        this.applyStats(resetHpToFull);
    }

    applyStats(resetHpToFull: boolean) {
        const L = fightLevelMul(this.level);
        const T = fightTierMul(this.tier);
        this._maxHp = Math.max(1, Math.round(this.baseMaxHp * L * T));
        this._atk = Math.max(0, Math.round(this.baseAtk * L * T));
        if (resetHpToFull || this._currentHp <= 0) {
            this._currentHp = this._maxHp;
        } else {
            this._currentHp = Math.min(this._currentHp, this._maxHp);
        }
        this.refreshHpBar();
    }

    takeDamage(amount: number, opts?: { displayAmount?: number }) {
        if (amount <= 0 || this._currentHp <= 0) return;
        const raw = Math.floor(amount);
        const dealt = Math.min(raw, this._currentHp);
        const prevHp = this._currentHp;
        this._currentHp = Math.max(0, this._currentHp - raw);
        const shown = opts?.displayAmount ?? dealt;
        FightDamageNumbers.tryShow(this.node, shown, 'toMob');
        hpPreviewLog(
            'MobRuntime',
            `takeDamage dealt=${dealt} raw=${raw} prevHp=${prevHp}→cur=${this._currentHp} mob=${this.node.name}`,
        );
        this.refreshHpBarAfterDamage(prevHp);
        if (this._currentHp <= 0) {
            this.node.getComponent(FightMobDeathPresentation)?.applyDeath();
            this.node.emit(FIGHT_MOB_DIED_EVENT, { mob: this.node } as FightMobDiedPayload);
        }
    }

    private resolveHpBar(): FightMobHpBar | null {
        const hpChild = this.hpBarNode?.isValid ? this.hpBarNode : this.node.getChildByName('HpBar');
        if (hpChild?.isValid) {
            const c = hpChild.getComponent(FightMobHpBar);
            if (c) return c;
        }
        return this.node.getComponent(FightMobHpBar);
    }

    private refreshHpBar() {
        const bar = this.resolveHpBar();
        if (!bar) return;
        const r = this._maxHp > 0 ? this._currentHp / this._maxHp : 0;
        bar.setRatio(r);
        bar.setMobHpPresentation(this.tier, this.baseDisplayName);
    }

    /** 受击后：血条先「掉血块变色」再收短（见 `FightMobHpBar.playHpDamagePreview`） */
    private refreshHpBarAfterDamage(prevHp: number) {
        const bar = this.resolveHpBar();
        if (!bar) {
            hpPreviewLog('MobRuntime', `refreshHpBarAfterDamage NO FightMobHpBar mob=${this.node.name}`);
            return;
        }
        if (prevHp > this._currentHp) {
            hpPreviewLog('MobRuntime', `refreshHpBarAfterDamage → playHpDamagePreview`);
            bar.playHpDamagePreview(prevHp, this._currentHp, this._maxHp);
        } else {
            hpPreviewLog('MobRuntime', `refreshHpBarAfterDamage → setRatio only (no prev>cur)`);
            bar.setRatio(this._maxHp > 0 ? this._currentHp / this._maxHp : 0);
        }
        bar.setMobHpPresentation(this.tier, this.baseDisplayName);
    }
}
