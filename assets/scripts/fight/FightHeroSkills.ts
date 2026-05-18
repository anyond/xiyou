import { _decorator, Component, Node, Sprite, SpriteFrame } from 'cc';
import { ensureFightCombatConfigLoaded } from './FightCombatConfigLoader';
import { FightHeroSkillModifierProvider } from './FightHeroSkillModifiers';
import { FightHeroStats, FIGHT_HERO_DIED_EVENT } from './FightHeroStats';
import type { ResolvedFightSkill } from './FightSkillDef';
import { resolveFightSkill } from './FightSkillResolver';
import { FightStageController } from './FightStageController';
import { getCombatRules, getGlobalSkillCooldownSec, getSkillDef } from './FightStatTables';

const { ccclass, property } = _decorator;

type HeroCastSession = {
    resolved: ResolvedFightSkill;
    elapsed: number;
    fired: boolean[];
    dash?: {
        remainingPx: number;
        speedPxPerSec: number;
        pushEnemies: boolean;
        rangePx: number;
    };
};

export type HeroSkillSlotCooldownUi = {
    remainSec: number;
    totalSec: number;
    kind: 'skill' | 'gcd';
};

/**
 * 挂在主角根节点。技能基础表见 `fight_combat_config.json` → `skills[]`；
 * 开招时快照 `ResolvedFightSkill`；换装后仅影响后续新施法。
 */
@ccclass('FightHeroSkills')
export class FightHeroSkills extends Component {
    @property({ type: FightStageController, tooltip: '留空则从父链向上查找 FightStageController' })
    stage: FightStageController | null = null;

    @property({ tooltip: 'SkillBasic → hero_001_basic_001' })
    skillIdSlot0 = 'hero_001_basic_001';

    @property({ tooltip: 'SkillDamage → hero_001_damage_001' })
    skillIdSlot1 = 'hero_001_damage_001';

    @property({ tooltip: 'SkillMove → hero_001_move_001' })
    skillIdSlotMove = 'hero_001_move_001';

    @property({ type: SpriteFrame, tooltip: 'visualKey attack1' })
    attack1SpriteFrame: SpriteFrame | null = null;

    @property({ type: SpriteFrame, tooltip: 'visualKey attack2' })
    attack2SpriteFrame: SpriteFrame | null = null;

    private _sprite: Sprite | null = null;
    private _idleSprite: SpriteFrame | null = null;
    private _casting: HeroCastSession | null = null;
    private _gcdRemain = 0;
    private _gcdTotal = 0;
    private readonly _skillCdRemain = new Map<string, number>();
    private readonly _skillCdTotal = new Map<string, number>();

    onLoad() {
        this._sprite = this.node.getComponent(Sprite);
        if (this._sprite) this._idleSprite = this._sprite.spriteFrame;
        this.node.on(FIGHT_HERO_DIED_EVENT, this.onHeroDied, this);
    }

    onDestroy() {
        if (this.node?.isValid) {
            this.node.off(FIGHT_HERO_DIED_EVENT, this.onHeroDied, this);
        }
    }

    start() {
        void ensureFightCombatConfigLoaded().then(() => {
            if (!this.isValid) return;
            this.node.getComponent(FightHeroStats)?.applyBattleFromConfig();
        });
    }

    update(dt: number) {
        if (this._gcdRemain > 0) this._gcdRemain = Math.max(0, this._gcdRemain - dt);
        for (const [id, t] of [...this._skillCdRemain.entries()]) {
            const next = Math.max(0, t - dt);
            if (next <= 1e-4) this._skillCdRemain.delete(id);
            else this._skillCdRemain.set(id, next);
        }

        if (!this._casting) return;

        const st = this._casting;
        st.elapsed += dt;

        const stage = this.resolveStage();
        const her = this.node.getComponent(FightHeroStats);
        if (!stage || !her) {
            this.abortCast();
            return;
        }

        if (st.dash && st.dash.remainingPx > 1e-3) {
            const step = Math.min(st.dash.speedPxPerSec * dt, st.dash.remainingPx);
            stage.applyHeroDashStep(step, st.dash.pushEnemies, st.dash.rangePx);
            st.dash.remainingPx -= step;
        }

        for (let i = 0; i < st.resolved.timeline.length; i++) {
            if (st.fired[i]) continue;
            if (st.elapsed + 1e-4 < st.resolved.timeline[i]!.atSec) continue;
            st.fired[i] = true;
            this.fireTimelineEntry(stage, her, st.resolved, st.resolved.timeline[i]!);
        }

        if (st.elapsed >= st.resolved.totalLockSec - 1e-4) {
            if (st.resolved.mpGainOnComplete > 0) her.addMp(st.resolved.mpGainOnComplete);
            if (st.resolved.cooldownSec > 0) {
                this._skillCdRemain.set(st.resolved.id, st.resolved.cooldownSec);
                this._skillCdTotal.set(st.resolved.id, st.resolved.cooldownSec);
            }
            this.finishCast();
        }
    }

    /** @param slot 0 基础 / 1 伤害 / 2 位移 */
    requestCast(slot: number): boolean {
        if (this._casting || this._gcdRemain > 1e-4) return false;

        const id = this.skillIdForSlot(slot).trim();
        const base = getSkillDef(id);
        if (!base) {
            console.warn(`[FightHeroSkills] unknown skill id: "${id}"`);
            return false;
        }

        const her = this.node.getComponent(FightHeroStats);
        const stage = this.resolveStage();
        if (!her || !stage) return false;
        if (!stage.isBattlePlaying()) return false;

        const haste = her.hasteTotalPercent;
        const resolved = resolveFightSkill(base, FightHeroSkillModifierProvider.collect(), haste);

        const cdLeft = this._skillCdRemain.get(resolved.id) ?? 0;
        if (cdLeft > 1e-4) return false;

        if (resolved.mpCost > 0 && her.mp < resolved.mpCost) return false;

        if (resolved.skillType !== 'move' && !stage.hasTargetForHeroSkill(resolved)) {
            return false;
        }

        if (!her.trySpendMp(resolved.mpCost)) return false;

        const gcdSec = getGlobalSkillCooldownSec() / (1 + Math.max(0, haste) / 100);
        this._gcdRemain = gcdSec;
        this._gcdTotal = gcdSec;

        const dashEntry = resolved.timeline.find((e) => e.effect.type === 'move')?.effect;
        let dashState: HeroCastSession['dash'];
        if (dashEntry && dashEntry.type === 'move') {
            const rules = getCombatRules();
            const rangePx =
                resolved.targeting.shape === 'forward' ? resolved.targeting.forwardPx : 100;
            dashState = {
                remainingPx: dashEntry.distancePx,
                speedPxPerSec: rules.heroMoveSpeedPxPerSec * dashEntry.speedMul,
                pushEnemies: dashEntry.pushEnemies,
                rangePx,
            };
        }

        this._casting = {
            resolved,
            elapsed: 0,
            fired: resolved.timeline.map(() => false),
            dash: dashState,
        };

        const sf = this.resolveAttackSprite(resolved.visualKey);
        if (this._sprite && sf) this._sprite.spriteFrame = sf;
        return true;
    }

    canCast(slot: number): boolean {
        if (this._casting || this._gcdRemain > 1e-4) return false;
        const id = this.skillIdForSlot(slot).trim();
        const base = getSkillDef(id);
        if (!base) return false;
        const her = this.node.getComponent(FightHeroStats);
        const stage = this.resolveStage();
        if (!her || !stage || her.isDead) return false;
        if (!stage.isBattlePlaying()) return false;

        const resolved = resolveFightSkill(base, FightHeroSkillModifierProvider.collect(), her.hasteTotalPercent);
        if ((this._skillCdRemain.get(resolved.id) ?? 0) > 1e-4) return false;
        if (resolved.mpCost > 0 && her.mp < resolved.mpCost) return false;
        if (resolved.skillType !== 'move' && !stage.hasTargetForHeroSkill(resolved)) return false;
        return true;
    }

    isCasting(): boolean {
        return this._casting !== null;
    }

    isOnGlobalCooldown(): boolean {
        return this._gcdRemain > 1e-4;
    }

    /** 技能专属 CD 或 GCD（专属 CD 优先）；无冷却或未开战时返回 null。 */
    getSlotCooldownUi(slot: number): HeroSkillSlotCooldownUi | null {
        const stage = this.resolveStage();
        if (!stage?.isBattlePlaying()) return null;

        const id = this.skillIdForSlot(slot).trim();
        if (!id) return null;

        const skillRemain = this._skillCdRemain.get(id) ?? 0;
        if (skillRemain > 1e-4) {
            const total = this._skillCdTotal.get(id) ?? skillRemain;
            return { remainSec: skillRemain, totalSec: Math.max(skillRemain, total), kind: 'skill' };
        }

        if (this._gcdRemain > 1e-4) {
            const total = this._gcdTotal > 1e-4 ? this._gcdTotal : this._gcdRemain;
            return { remainSec: this._gcdRemain, totalSec: Math.max(this._gcdRemain, total), kind: 'gcd' };
        }

        return null;
    }

    private skillIdForSlot(slot: number): string {
        if (slot === 0) return this.skillIdSlot0;
        if (slot === 1) return this.skillIdSlot1;
        if (slot === 2) return this.skillIdSlotMove;
        return '';
    }

    private fireTimelineEntry(
        stage: FightStageController,
        her: FightHeroStats,
        skill: ResolvedFightSkill,
        entry: ResolvedFightSkill['timeline'][0],
    ) {
        const eff = entry.effect;
        if (eff.type === 'damage') {
            const dmg = her.atk * eff.atkMul;
            stage.applyHeroSkillDamage(skill, dmg);
            return;
        }
        if (eff.type === 'cc_stun') {
            stage.applyHeroSkillCcStun(skill, eff.durationSec);
            return;
        }
        if (eff.type === 'move') {
            return;
        }
    }

    private resolveAttackSprite(key: string): SpriteFrame | null {
        if (key === 'attack2') return this.attack2SpriteFrame;
        return this.attack1SpriteFrame;
    }

    private resolveStage(): FightStageController | null {
        if (this.stage?.isValid) return this.stage;
        let n: Node | null = this.node;
        while (n) {
            const c = n.getComponent(FightStageController);
            if (c) return c;
            n = n.parent;
        }
        return null;
    }

    private onHeroDied() {
        this.abortCast();
    }

    /** 战败回到入口：清空施法 / GCD / 技能 CD（贴图由舞台 restoreHeroIdleVisual 统一恢复） */
    resetForEntry() {
        this._casting = null;
        this._gcdRemain = 0;
        this._gcdTotal = 0;
        this._skillCdRemain.clear();
        this._skillCdTotal.clear();
        const stage = this.resolveStage();
        if (stage) {
            stage.restoreHeroIdleVisual();
        } else if (this._sprite && this._idleSprite) {
            this._sprite.spriteFrame = this._idleSprite;
        }
    }

    private finishCast() {
        this._casting = null;
        this.restoreSpriteAfterCast();
    }

    private abortCast() {
        this._casting = null;
        this.restoreSpriteAfterCast();
    }

    private restoreSpriteAfterCast() {
        const stage = this.resolveStage();
        const frame = stage?.resolveHeroSpriteFrameAfterSkillCast() ?? this._idleSprite;
        if (this._sprite && frame) this._sprite.spriteFrame = frame;
    }
}
