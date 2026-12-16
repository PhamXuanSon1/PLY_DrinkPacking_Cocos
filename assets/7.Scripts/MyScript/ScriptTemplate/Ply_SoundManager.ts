import { _decorator, AudioClip, AudioSource, Node, Enum, CCFloat, CCInteger, game, Game } from 'cc';
import { Ply_Singleton } from './Ply_Singleton';
const { ccclass, property } = _decorator;

/**
 * Cac loai hieu ung am thanh (FX). Nhac nen phat qua AudioSource `bgm1`.
 * Thang / thua cho endcard (WinPopup, UI); con lai la am gameplay NewDrink (port DrinkPacking).
 */
export enum FxType {
    LevelWin = 0,
    LevelLose = 1,
    Click = 2,
    TapTopping = 3,
    Blocked = 4,
    LandNormal = 5,
    LandEnd = 6,
    ItemJump = 7,
    ToggleTab = 8,
    OrderComplete = 9,
    Boy0Happy = 10,
    Boy1Happy = 11,
    Girl0Happy = 12,
    Girl1Happy = 13,
    BoyAngry = 14,
    GirlAngry = 15,
    Good = 16,
    Great = 17,
    Excellent = 18,
    Amazing = 19,
    Unbelievable = 20,
    GemLanding = 21,
    Mess = 22,
}
Enum(FxType);

const FX_TYPE_COUNT = 23;

/** Clip + volume cua mot FX; repeatCount > 1 phat chong de to hon (giong Unity). */
@ccclass('SoundData')
class SoundData {
    @property(AudioClip)
    clip: AudioClip | null = null;

    @property({ type: CCFloat, range: [0, 1], slide: true })
    volume: number = 1;

    @property(CCInteger)
    repeatCount: number = 1;
}

@ccclass('FxAudio')
class FxAudio {
    @property({ type: SoundData, tooltip: 'SFX_Level_Win - Thang level' })
    levelWin: SoundData = new SoundData();

    @property({ type: SoundData, tooltip: 'SFX_Level_Lose - Thua level' })
    levelLose: SoundData = new SoundData();

    @property({ type: SoundData, tooltip: 'ClickButton - Cham bang chuyen ly' })
    click: SoundData = new SoundData();

    @property({ type: SoundData, tooltip: 'TapTile - Nha tay lay o topping' })
    tapTopping: SoundData = new SoundData();

    @property({ type: SoundData, tooltip: 'rr_sfx_blocked_2 - Khong lay duoc' })
    blocked: SoundData = new SoundData();

    @property({ type: SoundData, tooltip: 'sfx_item_landing_normal - Topping / ly dap xuong' })
    landNormal: SoundData = new SoundData();

    @property({ type: SoundData, tooltip: 'sfx_item_landing_end - Topping cuoi lam xong ly' })
    landEnd: SoundData = new SoundData();

    @property({ type: SoundData, tooltip: 'sfx_item_jump - Ly nhay' })
    itemJump: SoundData = new SoundData();

    @property({ type: SoundData, tooltip: 'sfx_toggle_tab - Ly doi sang thanh pham' })
    toggleTab: SoundData = new SoundData();

    @property({ type: SoundData, tooltip: 'sfx_oder_complete - Khach nhan du mon' })
    orderComplete: SoundData = new SoundData();

    @property({ type: SoundData, tooltip: 'boy0_happy - Giong vui nam 1' })
    boy0Happy: SoundData = new SoundData();

    @property({ type: SoundData, tooltip: 'boy1_happy - Giong vui nam 2' })
    boy1Happy: SoundData = new SoundData();

    @property({ type: SoundData, tooltip: 'girl0_happy - Giong vui nu 1' })
    girl0Happy: SoundData = new SoundData();

    @property({ type: SoundData, tooltip: 'girl1_happy - Giong vui nu 2' })
    girl1Happy: SoundData = new SoundData();

    @property({ type: SoundData, tooltip: 'boy_angry - Giong gian nam' })
    boyAngry: SoundData = new SoundData();

    @property({ type: SoundData, tooltip: 'girl_angry - Giong gian nu' })
    girlAngry: SoundData = new SoundData();

    @property({ type: SoundData, tooltip: 'good1 - Giong combo 1' })
    good: SoundData = new SoundData();

    @property({ type: SoundData, tooltip: 'great1 - Giong combo 2' })
    great: SoundData = new SoundData();

    @property({ type: SoundData, tooltip: 'excellent1 - Giong combo 3' })
    excellent: SoundData = new SoundData();

    @property({ type: SoundData, tooltip: 'amazing1 - Giong combo 4' })
    amazing: SoundData = new SoundData();

    @property({ type: SoundData, tooltip: 'unbelievable1 - Giong combo 5' })
    unbelievable: SoundData = new SoundData();

    @property({ type: SoundData, tooltip: 'sfx_gem_landing - Vien combo' })
    gemLanding: SoundData = new SoundData();

    @property({ type: SoundData, tooltip: 'mess - Tieng chu chay trong hoi thoai IntroCharacter' })
    mess: SoundData = new SoundData();
}

/** Ten truong trong FxAudio theo tung FxType. */
const FX_FIELDS: Record<FxType, keyof FxAudio> = {
    [FxType.LevelWin]: 'levelWin',
    [FxType.LevelLose]: 'levelLose',
    [FxType.Click]: 'click',
    [FxType.TapTopping]: 'tapTopping',
    [FxType.Blocked]: 'blocked',
    [FxType.LandNormal]: 'landNormal',
    [FxType.LandEnd]: 'landEnd',
    [FxType.ItemJump]: 'itemJump',
    [FxType.ToggleTab]: 'toggleTab',
    [FxType.OrderComplete]: 'orderComplete',
    [FxType.Boy0Happy]: 'boy0Happy',
    [FxType.Boy1Happy]: 'boy1Happy',
    [FxType.Girl0Happy]: 'girl0Happy',
    [FxType.Girl1Happy]: 'girl1Happy',
    [FxType.BoyAngry]: 'boyAngry',
    [FxType.GirlAngry]: 'girlAngry',
    [FxType.Good]: 'good',
    [FxType.Great]: 'great',
    [FxType.Excellent]: 'excellent',
    [FxType.Amazing]: 'amazing',
    [FxType.Unbelievable]: 'unbelievable',
    [FxType.GemLanding]: 'gemLanding',
    [FxType.Mess]: 'mess',
};

/**
 * Quan ly am thanh (BGM + FX). Truy cap qua Ply_SoundManager.Ins.
 * Tu tat tieng khi an app / khoa man / audioChanged / window.volume < 10, mo lai khi quay ve.
 */
@ccclass('Ply_SoundManager')
export class Ply_SoundManager extends Ply_Singleton {

    public static Ins: Ply_SoundManager | null = null;

    @property(FxAudio)
    fxAudio: FxAudio = new FxAudio();

    @property(AudioSource)
    bgm1: AudioSource | null = null;

    private fxSources: (AudioSource | null)[] = new Array(FX_TYPE_COUNT).fill(null);
    /** Tat tieng han (endcard / stopAll). */
    private isMute = false;
    /** Tat tieng tam thoi do nen tang: khong phat FX moi, BGM ve 0. */
    private silenced = false;
    private bgmVolume = 1;
    private offs: (() => void)[] = [];

    onLoad() {
        super.onLoad();
        Ply_SoundManager.Ins = this;
        this.bgmVolume = this.bgm1 ? this.bgm1.volume : 1;
    }

    start() {
        this.listenPlatform();
        this.schedule(this.checkVolume, 1);
        this.checkVolume();
    }

    /** Dang tat tieng (endcard hoac nen tang): khong phat gi. */
    get muted(): boolean { return this.isMute || this.silenced; }

    private checkVolume() {
        const v = (window as unknown as { volume?: number }).volume;
        if (v !== undefined) this.setSilenced(v < 10);
    }

    private listenPlatform() {
        const hide = () => this.setSilenced(true), show = () => this.setSilenced(false);
        game.on(Game.EVENT_HIDE, hide);
        game.on(Game.EVENT_SHOW, show);
        const onAudio = (e: Event) => this.setSilenced(!!(e as CustomEvent).detail?.mute);
        const onVis = () => this.setSilenced(document.hidden);
        window.addEventListener('audioChanged', onAudio);
        document.addEventListener('visibilitychange', onVis);
        document.addEventListener('pause', hide);
        document.addEventListener('play', show);
        this.offs.push(() => {
            game.off(Game.EVENT_HIDE, hide);
            game.off(Game.EVENT_SHOW, show);
            window.removeEventListener('audioChanged', onAudio);
            document.removeEventListener('visibilitychange', onVis);
            document.removeEventListener('pause', hide);
            document.removeEventListener('play', show);
        });
    }

    /** Tat / mo tieng tam thoi: BGM giu vi tri phat (volume 0), FX dang keu thi dung. */
    public setSilenced(on: boolean) {
        if (this.silenced === on) return;
        this.silenced = on;
        if (this.bgm1) this.bgm1.volume = on ? 0 : this.bgmVolume;
        if (on) this.stopAllFx();
    }

    /** Phat FX tren kenh rieng cua no: dang phat thi phat lai tu dau. */
    public playFx(fxType: FxType, loop = false) {
        const data = this.dataOf(fxType);
        if (!data) return;
        const source = this.sourceOf(fxType);
        source.clip = data.clip;
        source.volume = data.volume;
        source.loop = loop;
        source.play();
        if (!loop) for (let i = 1; i < data.repeatCount; i++) source.playOneShot(data.clip!, data.volume);
    }

    /** Sound thua: dang phat thi dung ngay roi phat lai tu dau. */
    public playFail(): void {
        const src = this.fxSources[FxType.LevelLose];
        if (src && src.playing) src.stop();
        this.playFx(FxType.LevelLose);
    }

    /** FX one-shot: khong cat am dang phat, cho phep chong nhau. */
    public playFxOneShot(fxType: FxType, volumeScale: number = 1): void {
        const data = this.dataOf(fxType);
        if (!data) return;
        this.sourceOf(fxType).playOneShot(data.clip!, data.volume * volumeScale);
    }

    /** Dung mot FX. */
    public stopFx(fxType: FxType) {
        this.fxSources[fxType]?.stop();
    }

    /** Phat nhac nen (neu chua phat). */
    public playBGM(): void {
        if (this.isMute) return;
        if (this.bgm1 && !this.bgm1.playing) this.bgm1.play();
    }

    /** Dung nhac nen. */
    public stopBGM(): void {
        this.bgm1?.stop();
    }

    /** Tat toan bo am thanh (BGM + FX) va khong phat nua. */
    public stopAll(): void {
        this.isMute = true;
        this.stopBGM();
        this.stopAllFx();
    }

    /** Bat lai am thanh sau stopAll. */
    public unmute() {
        this.isMute = false;
    }

    private stopAllFx() {
        for (const s of this.fxSources) s?.stop();
    }

    /** SoundData co clip cua FX, hoac null neu dang tat tieng / chua gan clip. */
    private dataOf(type: FxType): SoundData | null {
        if (this.muted) return null;
        const field = FX_FIELDS[type];
        const data = field ? this.fxAudio[field] : null;
        return data && data.clip ? data : null;
    }

    private sourceOf(type: FxType): AudioSource {
        let s = this.fxSources[type];
        if (!s) {
            const n = new Node(`SoundFX_${FxType[type]}`);
            n.setParent(this.node);
            s = this.fxSources[type] = n.addComponent(AudioSource);
        }
        return s;
    }

    onDestroy() {
        for (const off of this.offs) off();
        this.offs = [];
        super.onDestroy();
        if (Ply_SoundManager.Ins === this) Ply_SoundManager.Ins = null;
    }
}
