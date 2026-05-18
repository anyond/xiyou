import { _decorator, Component, JsonAsset, resources } from 'cc';
import { ensureFightCombatConfigLoaded } from './FightCombatConfigLoader';
import { FIGHT_MOB_DIED_EVENT } from './FightMobRuntime';
import { FightStageController } from './FightStageController';
import {
    parseEncounterJson,
    pickDangyaoZone,
    randomIntInclusive,
    rollDangyaoMobLevelForZone,
    rollTierFromHeroLevel,
    rollTierFromWeights,
    type FightSpawnRequest,
    type ResolvedDangyaoEncounter,
    type ResolvedDangyaoZone,
    type ResolvedDungeonEncounter,
    type ResolvedEncounter,
    type ResolvedWaveSpec,
    weightedPickIndex,
} from './FightWaveSpec';

const { ccclass, property } = _decorator;

let _encounterLoadCache = new Map<string, Promise<ResolvedEncounter | null>>();

function loadEncounterJson(path: string): Promise<ResolvedEncounter | null> {
    const hit = _encounterLoadCache.get(path);
    if (hit) return hit;
    const p = new Promise<ResolvedEncounter | null>((resolve) => {
        resources.load(path, JsonAsset, (err, asset) => {
            if (err || !asset?.json) {
                console.warn('[FightEncounterDirector] load failed:', path, err?.message ?? err);
                resolve(null);
                return;
            }
            resolve(parseEncounterJson(asset.json));
        });
    });
    _encounterLoadCache.set(path, p);
    return p;
}

export type DangyaoZoneUiRow = {
    id: string;
    displayName: string;
    zoneIndex: number;
    unlocked: boolean;
    isActive: boolean;
};

/**
 * 荡妖：多分区 `zones` + 规则随机；副本：逐波 `waves`。
 * 与 `FightStageController` 同节点，由舞台在 onLoad 时 `addComponent`（若预制体未手动挂）。
 */
@ccclass('FightEncounterDirector')
export class FightEncounterDirector extends Component {
    @property({
        tooltip:
            'resources 下路径，无扩展名。荡妖：config/fight/dangyao_encounter；副本：config/fight/dungeon_encounter_example',
    })
    encounterJsonPath = 'config/fight/dangyao_encounter';

    @property({
        tooltip:
            '留空：按主角等级与 JSON 的 autoSelectZoneByPlayerLevel 自动选荡妖区；填 zones[].id：手动区（未解锁则回退自动）',
    })
    preferredDangyaoZoneId = '';

    private _stage: FightStageController | null = null;
    private _data: ResolvedEncounter | null = null;
    /** 预加载的荡妖表，供选区 UI 在开局前读取 */
    private _previewDangyao: ResolvedDangyaoEncounter | null = null;
    private _activeDangyaoZone: ResolvedDangyaoZone | null = null;
    private _waveIndex = 0;
    private _aliveInWave = 0;
    private _fighting = false;
    private _ignoreMobDeath = false;

    onLoad() {
        this._stage = this.getComponent(FightStageController);
        void loadEncounterJson(this.encounterJsonPath).then((d) => {
            if (!this.isValid || !d || d.mode !== 'dangyao') return;
            this._previewDangyao = d;
        });
    }

    /** UI：当前主角下各荡妖区是否解锁、当前生效区 id */
    getDangyaoZoneListForUi(): DangyaoZoneUiRow[] {
        const data =
            this._data?.mode === 'dangyao' ? this._data : this._previewDangyao;
        if (!data || data.mode !== 'dangyao') return [];
        const hero = this._stage?.getEncounterHeroLevel() ?? 1;
        const activeId = this._activeDangyaoZone?.id ?? '';
        return data.zones.map((z) => ({
            id: z.id,
            displayName: z.displayName,
            zoneIndex: z.zoneIndex,
            unlocked: hero >= z.unlockMinPlayerLevel,
            isActive: z.id === activeId,
        }));
    }

    getActiveDangyaoZoneId(): string {
        return this._activeDangyaoZone?.id ?? '';
    }

    /**
     * 玩家选择荡妖区：写入 preferredDangyaoZoneId；若已开战则立即换区视觉与后续波次池/钳制。
     * @returns 是否接受（未解锁或 id 不存在为 false）
     */
    setPreferredDangyaoZoneId(zoneId: string): boolean {
        const data =
            this._data?.mode === 'dangyao' ? this._data : this._previewDangyao;
        if (!data || data.mode !== 'dangyao') return false;
        const hero = this._stage?.getEncounterHeroLevel() ?? 1;
        const z = data.zones.find((x) => x.id === zoneId);
        if (!z || hero < z.unlockMinPlayerLevel) return false;
        this.preferredDangyaoZoneId = zoneId;
        this.resolveActiveDangyaoZone(data, hero);
        if (this._activeDangyaoZone && this._stage?.isValid) {
            this._stage.applyDangyaoZoneVisuals(this._activeDangyaoZone);
        }
        return true;
    }

    /** 清空手动区，之后进荡妖再按自动规则选区 */
    clearPreferredDangyaoZoneId() {
        this.preferredDangyaoZoneId = '';
        const data =
            this._data?.mode === 'dangyao' ? this._data : this._previewDangyao;
        if (!data || data.mode !== 'dangyao' || !this._stage?.isValid) return;
        const hero = this._stage.getEncounterHeroLevel();
        this.resolveActiveDangyaoZone(data, hero);
        if (this._activeDangyaoZone) {
            this._stage.applyDangyaoZoneVisuals(this._activeDangyaoZone);
        }
    }

    beginEncounter() {
        this.unscheduleAllCallbacks();
        this._ignoreMobDeath = true;
        this._fighting = false;
        this._aliveInWave = 0;
        this._waveIndex = 0;
        this._activeDangyaoZone = null;

        const stage = this._stage ?? this.getComponent(FightStageController);
        this._stage = stage;
        if (!stage?.isValid) {
            this._ignoreMobDeath = false;
            return;
        }

        const path = this.encounterJsonPath;
        void Promise.all([ensureFightCombatConfigLoaded(), loadEncounterJson(path)]).then(([_, data]) => {
            if (!this.isValid || !stage.isValid) {
                this._ignoreMobDeath = false;
                return;
            }
            this._data = data;
            if (this._data?.mode === 'dangyao') {
                this._previewDangyao = this._data;
            }
            if (!this._data) {
                console.warn('[FightEncounterDirector] encounter JSON invalid or empty:', path);
                this._ignoreMobDeath = false;
                return;
            }
            if (this._data.mode === 'dungeon' && this._data.waves.length === 0) {
                console.warn('[FightEncounterDirector] dungeon has no waves');
                this._ignoreMobDeath = false;
                return;
            }
            if (this._data.mode === 'dangyao') {
                if (!this._data.zones.length) {
                    console.warn('[FightEncounterDirector] dangyao has no zones');
                    this._ignoreMobDeath = false;
                    return;
                }
                const hero = stage.getEncounterHeroLevel();
                this.resolveActiveDangyaoZone(this._data, hero);
                if (!this._activeDangyaoZone) {
                    console.warn('[FightEncounterDirector] dangyao: could not pick a zone');
                    this._ignoreMobDeath = false;
                    return;
                }
                stage.applyDangyaoZoneVisuals(this._activeDangyaoZone);
            }

            this._fighting = true;
            this._ignoreMobDeath = false;
            this._waveIndex = 0;

            const delay =
                this._data.firstWaveSpawnDelaySec != null && this._data.firstWaveSpawnDelaySec >= 0
                    ? this._data.firstWaveSpawnDelaySec
                    : stage.mobSpawnDelaySec;
            this.scheduleOnce(() => {
                if (this.isValid && this._fighting) this.spawnCurrentWave();
            }, Math.max(0, delay));
        });
    }

    resetEncounter() {
        this.unscheduleAllCallbacks();
        this._ignoreMobDeath = true;
        this._fighting = false;
        this._aliveInWave = 0;
        this._waveIndex = 0;
        this._activeDangyaoZone = null;
        this.scheduleOnce(() => {
            this._ignoreMobDeath = false;
        }, 0);
    }

    /** 主角阵亡：停刷怪与波次调度，保留场上尸体 */
    endEncounterOnHeroDefeat() {
        this.unscheduleAllCallbacks();
        this._fighting = false;
        this._ignoreMobDeath = true;
    }

    private resolveActiveDangyaoZone(data: ResolvedDangyaoEncounter, heroLevel: number) {
        const pref =
            this.preferredDangyaoZoneId && this.preferredDangyaoZoneId.length > 0
                ? this.preferredDangyaoZoneId
                : null;
        this._activeDangyaoZone = pickDangyaoZone(data.zones, heroLevel, pref, data.autoSelectZoneByPlayerLevel);
    }

    private spawnCurrentWave() {
        const stage = this._stage;
        const data = this._data;
        if (!this._fighting || !stage?.isValid || !data) return;

        if (data.mode === 'dangyao') {
            if (!this._activeDangyaoZone) {
                this.resolveActiveDangyaoZone(data, stage.getEncounterHeroLevel());
            }
            if (this._activeDangyaoZone) this.spawnDangyaoWave(data, this._activeDangyaoZone);
            return;
        }
        const wave = data.waves[this._waveIndex];
        if (!wave) return;
        this.spawnDungeonWave(stage, data, wave);
    }

    private spawnDangyaoWave(data: ResolvedDangyaoEncounter, zone: ResolvedDangyaoZone) {
        const stage = this._stage;
        if (!stage?.isValid) return;

        const heroLv = stage.getEncounterHeroLevel();
        const { countMin, countMax, pool } = zone.spawn;
        const count = randomIntInclusive(countMin, countMax);
        const tierRules = zone.tierByHeroLevel ?? data.tierByHeroLevel;
        let spawned = 0;

        for (let i = 0; i < count; i++) {
            const poolIdx = weightedPickIndex(pool.map((p) => p.weight));
            const pick = pool[poolIdx];
            if (!pick) continue;
            const mobLevel = rollDangyaoMobLevelForZone(heroLv, data.mobLevel, zone);
            const tier = rollTierFromHeroLevel(tierRules, heroLv);
            const req: FightSpawnRequest = {
                prefabKey: pick.prefabKey,
                archetypeId: pick.archetypeId,
                level: mobLevel,
                tier,
                xOffset: i * 40,
            };
            const node = stage.spawnMobFromRequest(req);
            if (node?.isValid) {
                spawned++;
                node.once(FIGHT_MOB_DIED_EVENT, this.onMobDied, this);
            }
        }

        this._aliveInWave = spawned;
        if (spawned === 0) {
            this.scheduleOnce(() => this.onWaveFullyClearedDangyao(data), 0);
        }
    }

    private spawnDungeonWave(stage: FightStageController, _data: ResolvedDungeonEncounter, wave: ResolvedWaveSpec) {
        const count = randomIntInclusive(wave.countMin, wave.countMax);
        const mobLevel = wave.mobLevel ?? stage.mobDefaultLevel;
        let spawned = 0;

        for (let i = 0; i < count; i++) {
            const poolIdx = weightedPickIndex(wave.pool.map((p) => p.weight));
            const pick = wave.pool[poolIdx];
            if (!pick) continue;
            const tier = rollTierFromWeights(wave.tierWeights);
            const req: FightSpawnRequest = {
                prefabKey: pick.prefabKey,
                archetypeId: pick.archetypeId,
                level: mobLevel,
                tier,
                xOffset: i * 40,
            };
            const node = stage.spawnMobFromRequest(req);
            if (node?.isValid) {
                spawned++;
                node.once(FIGHT_MOB_DIED_EVENT, this.onMobDied, this);
            }
        }

        this._aliveInWave = spawned;
        if (spawned === 0) {
            this.scheduleOnce(() => this.onWaveFullyClearedDungeon(wave), 0);
        }
    }

    private onMobDied() {
        if (this._ignoreMobDeath || !this._fighting) return;
        this._aliveInWave--;
        if (this._aliveInWave > 0) return;

        const data = this._data;
        if (!data) return;

        if (data.mode === 'dangyao') {
            this.onWaveFullyClearedDangyao(data);
            return;
        }
        const wave = data.waves[this._waveIndex];
        if (wave) this.onWaveFullyClearedDungeon(wave);
    }

    private onWaveFullyClearedDangyao(data: ResolvedDangyaoEncounter) {
        if (!this._fighting || !this.isValid) return;
        const gap = Math.max(0, data.nextWaveGapSec);
        this.scheduleOnce(() => {
            if (this.isValid && this._fighting) this.spawnCurrentWave();
        }, gap);
    }

    private onWaveFullyClearedDungeon(wave: ResolvedWaveSpec) {
        if (!this._fighting || !this.isValid) return;
        const data = this._data;
        if (!data || data.mode !== 'dungeon') return;

        const gap = Math.max(0, wave.nextWaveGapSec);
        this.scheduleOnce(() => this.advanceDungeonWave(), gap);
    }

    private advanceDungeonWave() {
        if (!this._fighting || !this.isValid) return;
        const data = this._data;
        if (!data || data.mode !== 'dungeon') return;

        this._waveIndex++;
        if (this._waveIndex >= data.waves.length) {
            if (data.loopWaves) {
                this._waveIndex = 0;
            } else {
                this._fighting = false;
                return;
            }
        }
        this.spawnCurrentWave();
    }
}
