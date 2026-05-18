/**
 * 记录「本次战斗」是从哪个入口开始的，战败退出时回到对应页面。
 * 荡妖：`BottomNavBar` 点开始荡妖时登记；副本：进本前调用 `beginDungeon`。
 */
export type FightBattleEntryKind = 'dangyao' | 'dungeon';

let _kind: FightBattleEntryKind = 'dangyao';
let _entryPageName = 'PageFight';

export const FightBattleEntryContext = {
    get kind(): FightBattleEntryKind {
        return _kind;
    },

    get entryPageName(): string {
        return _entryPageName;
    },

    beginDangyao(entryPageName = 'PageFight') {
        _kind = 'dangyao';
        _entryPageName = entryPageName;
    },

    beginDungeon(entryPageName = 'PageAdventure') {
        _kind = 'dungeon';
        _entryPageName = entryPageName;
    },
};
