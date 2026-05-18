import { _decorator, Component, director, Node } from 'cc';
import { ensureFightCombatConfigLoaded } from './FightCombatConfigLoader';
import { FightMobRuntime } from './FightMobRuntime';
import type { ResolvedFightSkill } from './FightSkillDef';
import { resolveFightSkill } from './FightSkillResolver';
import { getGlobalSkillCooldownSec, getSkillDef } from './FightStatTables';

const { ccclass, property } = _decorator;

type MobSkillStageLike = {
    isValid: boolean;
    isBattlePlaying(): boolean;
    isMobEngagedWithHero(): boolean;
    hasTargetForMobSkill(mob: Node, skill: ResolvedFightSkill): boolean;
    applyMobSkillDamage(mob: Node | null, skill: ResolvedFightSkill, damage: number): void;
};

type MobCastSession = {
    resolved: ResolvedFightSkill;
    elapsed: number;
    fired: boolean[];
    slotIndex: number;
};

@ccclass('FightMobSkills')
export class FightMobSkills extends Component {
    @property({ type: Node, tooltip: '一般留空，沿父链查找 FightStageController' })
    stageRoot: Node | null = null;

    @property({ tooltip: '槽位 1 技能 id' })
    skillIdSlot1 = 'mob_melee_basic_001';

    @property({ tooltip: '槽位 2；留空不用' })
    skillIdSlot2 = 'mob_melee_damage_001';

    @property({ tooltip: '槽位 3；留空不用' })
    skillIdSlot3 = '';

    @property({ tooltip: '0=顺序选第一个可用；1=随机' })
    skillPickMode = 0;

    @property({ tooltip: '仅在与主角接战距离内才放技能' })
    attackOnlyWhenEngaged = true;

    private readonly _slotCdRemain: [number, number, number] = [0, 0, 0];
    private _gcdRemain = 0;
    private _casting: MobCastSession | null = null;

    start() {
        void ensureFightCombatConfigLoaded();
    }

    update(dt: number) {
        const stage = this.resolveStage();
        if (!stage?.isValid || !stage.isBattlePlaying()) return;

        const rt = this.node.getComponent(FightMobRuntime);
        if (!rt || rt.currentHp <= 0) {
            this._casting = null;
            return;
        }

        for (let i = 0; i < 3; i++) {
            this._slotCdRemain[i] = Math.max(0, this._slotCdRemain[i] - dt);
        }
        if (this._gcdRemain > 0) this._gcdRemain = Math.max(0, this._gcdRemain - dt);

        if (this._casting) {
            this.tickCast(dt, stage, rt);
            return;
        }

        if (this.attackOnlyWhenEngaged && !stage.isMobEngagedWithHero()) return;
        if (this._gcdRemain > 1e-4) return;

        const slot = this.pickReadySkillSlot(stage);
        if (slot < 0) return;

        const id = this.skillIdForSlot(slot).trim();
        const base = getSkillDef(id);
        if (!base) return;

        const resolved = resolveFightSkill(base, [], 0);
        if (!stage.hasTargetForMobSkill(this.node, resolved)) return;

        this._gcdRemain = getGlobalSkillCooldownSec();
        this._casting = {
            resolved,
            elapsed: 0,
            fired: resolved.timeline.map(() => false),
            slotIndex: slot,
        };
    }

    private tickCast(dt: number, stage: MobSkillStageLike, rt: FightMobRuntime) {
        const st = this._casting;
        if (!st) return;
        if (!rt.isValid || rt.currentHp <= 0) {
            this._casting = null;
            return;
        }

        st.elapsed += dt;

        for (let i = 0; i < st.resolved.timeline.length; i++) {
            if (st.fired[i]) continue;
            if (st.elapsed + 1e-4 < st.resolved.timeline[i]!.atSec) continue;
            st.fired[i] = true;
            const entry = st.resolved.timeline[i]!;
            if (entry.effect.type === 'damage') {
                const dmg = rt.atk * entry.effect.atkMul;
                stage.applyMobSkillDamage(this.node, st.resolved, dmg);
            }
        }

        if (st.elapsed >= st.resolved.totalLockSec - 1e-4) {
            if (st.resolved.cooldownSec > 0) {
                this._slotCdRemain[st.slotIndex] = st.resolved.cooldownSec;
            }
            this._casting = null;
        }
    }

    private pickReadySkillSlot(stage: MobSkillStageLike): number {
        const candidates: number[] = [];
        for (let s = 0; s < 3; s++) {
            if (this._slotCdRemain[s] > 1e-4) continue;
            const id = this.skillIdForSlot(s).trim();
            if (!id) continue;
            const base = getSkillDef(id);
            if (!base) continue;
            const resolved = resolveFightSkill(base, [], 0);
            if (!stage.hasTargetForMobSkill(this.node, resolved)) continue;
            candidates.push(s);
        }
        if (candidates.length === 0) return -1;
        if (this.skillPickMode === 1) {
            return candidates[Math.floor(Math.random() * candidates.length)]!;
        }
        return candidates[0];
    }

    private skillIdForSlot(slot: number): string {
        if (slot === 0) return this.skillIdSlot1;
        if (slot === 1) return this.skillIdSlot2;
        return this.skillIdSlot3;
    }

    private resolveStage(): MobSkillStageLike | null {
        if (this.stageRoot?.isValid) {
            const direct = this.stageRoot.getComponent('FightStageController') as MobSkillStageLike | null;
            if (direct) return direct;
            let p: Node | null = this.stageRoot;
            while (p) {
                const c = p.getComponent('FightStageController') as MobSkillStageLike | null;
                if (c) return c;
                p = p.parent;
            }
        }
        let n: Node | null = this.node;
        while (n) {
            const c = n.getComponent('FightStageController') as MobSkillStageLike | null;
            if (c) return c;
            n = n.parent;
        }
        const scene = director.getScene();
        if (scene?.isValid) return FightMobSkills.findStageControllerInTree(scene);
        return null;
    }

    private static findStageControllerInTree(root: Node): MobSkillStageLike | null {
        const hit = root.getComponent('FightStageController') as MobSkillStageLike | null;
        if (hit) return hit;
        for (const ch of root.children) {
            const d = FightMobSkills.findStageControllerInTree(ch);
            if (d) return d;
        }
        return null;
    }
}
