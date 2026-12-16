import { _decorator, Color, Component, Font, Label, Node, Sprite, SpriteFrame, Tween, tween, UITransform, Vec3 } from 'cc';
import { Active, Customers, SpotLeft, SpotRight } from './Customers';
import { Mood } from './CustomerView';
import { backIn, backOut, quadOut, randRange, sineInOut } from './Tw';
import { playAngryVoice } from './Kit';
const { ccclass, property } = _decorator;

/** Câu thoại gốc (InGame.csv IG.Talk_Thirsty0-13 / IG.Talk_Angry0-13). */
const THIRSTY = [
    'So thirsty...', 'My throat is a desert...', 'Is it ready yet? Yet?', 'Tick tock, tick tock...',
    'My straw feels lonely...', 'I can hear my tummy...', 'Patience... fading...', "I'll just wait... forever?",
    'Is that mine? ...No?', 'I can wait. Probably.', '*stares at the cups*', 'Counting tiles... 1, 2...',
    'My phone died waiting.', 'Smells good... still waiting.',
];
const ANGRY = [
    'Hurry up!', "I'm aging here!", 'My drink! My drink!', "Ugh, I'm melting!", 'I grew a beard waiting!',
    'Faster than a snail, please!', "It's a drink, not a novel!", 'Do I tip first or what?!', "I'll leave a 1-star review!",
    'Even my cat is faster!', 'HELLO?! Over here!', 'My patience left the chat.', "I'm turning into a raisin!", 'Did you forget me?!',
];

/** Kiểu nhún / lắc khi nói: số nhịp, thời gian mỗi nhịp (giây), độ nhún khách, góc lắc bong bóng (độ), độ phình bong bóng, thời gian giữ (giây). */
interface Style { beats: number; beatDuration: number; squash: number; angle: number; punch: number; hold: number; }
const NORMAL: Style = { beats: 3, beatDuration: 0.18, squash: 0.05, angle: 6, punch: 0.04, hold: 1.2 };
const ANGRY_STYLE: Style = { beats: 4, beatDuration: 0.12, squash: 0.08, angle: 10, punch: 0.08, hold: 1.2 };

/**
 * Đồng hồ chờ của một chỗ trước quầy: đang theo dõi khách nào (who), tiến độ lần cuối (progress),
 * đã chờ bao lâu (elapsed), tới mốc nào thì nói (next), lần nói tới có giận không (angry), đang nói không (talking).
 */
interface SpotClock { spot: number; who: Active | null; progress: number; elapsed: number; next: number; angry: boolean; talking: boolean; }

/**
 * DemoCustomerChat: khách đang đứng chờ lâu không có tiến triển thì "nói".
 * Lần 1 (~15 s): câu khát nước; từ lần 2 (~28 s, rồi mỗi ~12 s): câu giận + mặt Angry.
 * Khi nói: bong bóng order thu lại, bong bóng chat (đặt sẵn trong scene ở pointChat_Right / pointChat_Left) bật lên,
 * lắc theo nhịp cùng khách nhún, giữ 1.2 s rồi ẩn, bong bóng order hiện lại.
 * "Tiến triển" = khách vừa được giữ chỗ / giao thêm món (Active.progress đổi) -> đồng hồ chờ đếm lại từ 0.
 * Mỗi lúc chỉ một khách nói (nextFree); hết game (Customers.running() = false) thì đồng hồ đứng.
 */
@ccclass('Chat')
export class Chat extends Component {
    @property({ type: Customers, tooltip: 'Hàng khách (Customers) để biết khách nào đang chờ và cho khách nhún khi nói' }) customers: Customers | null = null;
    @property({ type: Node, tooltip: 'Node bong bóng chat của khách bên phải (ChatRight)' }) bubbleRight: Node | null = null;
    @property({ type: Node, tooltip: 'Node bong bóng chat của khách bên trái (ChatLeft)' }) bubbleLeft: Node | null = null;
    @property({ type: Sprite, tooltip: 'Sprite nền bong bóng phải (trên chính node bubbleRight): đổi ảnh khát / giận' }) spriteRight: Sprite | null = null;
    @property({ type: Sprite, tooltip: 'Sprite nền bong bóng trái (trên chính node bubbleLeft): đổi ảnh khát / giận' }) spriteLeft: Sprite | null = null;
    @property({ type: Label, tooltip: 'Label câu thoại của bong bóng phải (ChatRight/Text)' }) labelRight: Label | null = null;
    @property({ type: Label, tooltip: 'Label câu thoại của bong bóng trái (ChatLeft/Text)' }) labelLeft: Label | null = null;
    @property({ type: SpriteFrame, tooltip: 'Bong bóng câu khát (giọt mồ hôi góc phải)' }) thirstyFrame: SpriteFrame | null = null;
    @property({ type: SpriteFrame, tooltip: 'Bong bóng câu giận (dấu gân đỏ góc phải)' }) angryFrame: SpriteFrame | null = null;
    @property({ type: Font, tooltip: 'Font chữ thoại (để trống = font hệ thống)' }) font: Font | null = null;
    @property({ tooltip: 'Màu chữ câu khát nước' }) thirstyColor = new Color(110, 62, 40, 255);
    @property({ tooltip: 'Màu chữ câu giận' }) angryColor = new Color(160, 52, 30, 255);
    @property({ tooltip: 'Bề rộng bong bóng (px); cao theo tỉ lệ ảnh' }) bubbleWidth = 270;
    @property({ tooltip: 'Vùng chữ: lề trái/phải, trên, dưới (tỉ lệ theo kích thước bong bóng) — chừa đuôi bong bóng và dấu góc' }) textInset = new Vec3(0.07, 0.1, 0.24);
    @property({ tooltip: 'Cỡ chữ thoại (px); câu dài tự co nhỏ cho vừa (SHRINK)' }) fontSize = 24;
    @property({ tooltip: 'Chờ bao lâu không tiến triển thì nói câu khát nước lần đầu (giây)' }) thirstyDelay = 15;
    @property({ tooltip: 'Mốc nói câu giận lần đầu, tính từ lúc bắt đầu chờ (giây)' }) angryDelay = 28;
    @property({ tooltip: 'Sau câu giận đầu, cứ bao lâu nói câu giận một lần (giây)' }) angryRepeat = 12;
    @property({ tooltip: 'Cộng thêm ngẫu nhiên 0 → giá trị này vào mỗi mốc nói (giây), để 2 khách không nói cùng lúc' }) randomDelay = 4;
    @property({ tooltip: 'Khoảng nghỉ tối thiểu sau khi một khách nói xong mới tới lượt khách khác (giây)' }) speakGap = 0.5;
    @property({ tooltip: 'Thời gian thu bong bóng order trước khi nói (giây)' }) panelHideDuration = 0.12;
    @property({ tooltip: 'Thời gian hiện lại bong bóng order sau khi nói (giây)' }) panelShowDuration = 0.22;
    @property({ tooltip: 'Thời gian bong bóng chat bật lên (giây)' }) bubbleShowDuration = 0.25;
    @property({ tooltip: 'Thời gian bong bóng chat thu lại (giây)' }) bubbleHideDuration = 0.15;

    private clocks: SpotClock[] = [SpotRight, SpotLeft].map(spot => ({ spot, who: null, progress: 0, elapsed: 0, next: 0, angry: false, talking: false }));
    /** thời điểm (theo this.time) sớm nhất mà khách tiếp theo được nói */
    private nextFree = 0;
    /** đồng hồ thật của component (giây, luôn chạy) */
    private time = 0;
    /** scale gốc của từng bong bóng chat (pop về đúng giá trị này) */
    private bubbleScale = new Map<Node, Vec3>();

    /** Ghi scale gốc, áp kiểu bong bóng mặc định (khát) và ẩn 2 bong bóng chat. */
    onLoad() {
        for (const b of [this.bubbleRight, this.bubbleLeft]) {
            if (!b) continue;
            this.bubbleScale.set(b, b.scale.clone());
            this.styleBubble(b, this.thirstyFrame);
            b.active = false;
        }
    }

    update(dt: number) {
        const q = this.customers;
        if (!q) return;
        // Tutorial đang khóa thao tác / hết game: vẫn dọn khách đổi, nhưng mọi đồng hồ chờ đều dừng.
        const step = q.running() ? dt : 0;
        this.time += step;
        for (const c of this.clocks) this.tick(q, c, step);
    }

    /** Khách đang theo dõi đang giận thì cho về mặt thường. */
    private calm(c: SpotClock) {
        const v = c.who ? c.who.visual : null;
        if (v && v.mood === Mood.Angry) v.setMood(Mood.Normal);
    }

    /**
     * Cập nhật đồng hồ một chỗ: không có khách ready -> dừng nói, reset; đổi khách hoặc khách có tiến triển -> đếm lại;
     * đủ thời gian chờ và không ai khác đang nói -> nói (lần đầu câu khát, các lần sau câu giận).
     */
    private tick(q: Customers, c: SpotClock, dt: number) {
        const a = q.at(c.spot);
        if (!a || !a.ready) {
            if (c.who) this.calm(c);
            if (c.talking) this.stopTalk(c, false);
            c.who = null;
            return;
        }
        const prog = a.progress;
        if (c.who !== a || c.progress !== prog) {
            this.calm(c);
            // cùng khách (vừa có tiến triển) thì hiện lại bong bóng order; khách khác thì bong bóng order do Customers lo
            if (c.talking) this.stopTalk(c, c.who === a);
            c.who = a; c.progress = prog; c.elapsed = 0; c.angry = false;
            c.next = this.thirstyDelay + randRange(0, this.randomDelay);
            return;
        }
        c.elapsed += dt;
        if (dt <= 0 || c.talking || c.elapsed < c.next || this.time < this.nextFree) return;
        const angry = c.angry;
        // mốc kế: sau câu khát -> chờ tới angryDelay (tính từ đầu); sau câu giận -> thêm angryRepeat
        c.next = c.elapsed + (angry ? this.angryRepeat : this.angryDelay - this.thirstyDelay) + randRange(0, this.randomDelay);
        c.angry = true;
        this.talk(q, c, a, angry);
    }

    /** Bong bóng chat của chỗ `spot`. */
    private bubbleOf(spot: number) { return spot === SpotRight ? this.bubbleRight : this.bubbleLeft; }
    /** Sprite nền / Label thoại của bong bóng b (phải hoặc trái). */
    private spriteOf(b: Node) { return b === this.bubbleRight ? this.spriteRight : this.spriteLeft; }
    private labelOf(b: Node) { return b === this.bubbleRight ? this.labelRight : this.labelLeft; }

    /**
     * Cho khách `a` ở chỗ của đồng hồ `c` nói một câu (angry = câu giận + mặt giận + giọng giận).
     * Khoá lượt nói (nextFree) cho tới khi cả chuỗi anim xong + speakGap. Không có bong bóng chat thì chỉ nhún.
     */
    private talk(q: Customers, c: SpotClock, a: Active, angry: boolean) {
        const st = angry ? ANGRY_STYLE : NORMAL;
        const bubble = this.bubbleOf(c.spot);
        const panel = q.panelOf(c.spot);
        const speakTime = this.panelHideDuration + this.bubbleShowDuration + st.beats * st.beatDuration + st.hold + this.bubbleHideDuration + this.panelShowDuration;
        this.nextFree = this.time + speakTime + this.speakGap;
        if (angry) { a.angry = true; a.visual.setMood(Mood.Angry); playAngryVoice(q.genderOf(a)); }
        c.talking = true;
        // 1) thu bong bóng order
        if (panel && panel.node.active) {
            Tween.stopAllByTarget(panel.node);
            tween(panel.node).to(this.panelHideDuration, { scale: new Vec3(0, 0, 1) }, { easing: backIn() }).start();
        }
        if (!bubble) {
            this.scheduleOnce(() => { if (q.at(c.spot) === a && !a.leaving) q.speak(a, false, st.beats, st.squash, st.beatDuration); }, this.panelHideDuration);
            this.scheduleOnce(() => this.stopTalk(c), speakTime);
            return;
        }
        const lines = angry ? ANGRY : THIRSTY;
        this.styleBubble(bubble, angry ? this.angryFrame : this.thirstyFrame);
        const label = this.labelOf(bubble);
        if (label) {
            label.string = lines[Math.floor(Math.random() * lines.length)];
            label.color = angry ? this.angryColor : this.thirstyColor;
        }
        const s = this.bubbleScale.get(bubble) ?? Vec3.ONE;
        Tween.stopAllByTarget(bubble);
        bubble.active = true;
        bubble.angle = 0;
        bubble.setScale(0, 0, 1);
        // 2) bong bóng chat bật lên, 3) lắc theo nhịp + khách nhún, 4) giữ, 5) ẩn, 6) order hiện lại
        let t = tween(bubble).delay(this.panelHideDuration)
            .to(this.bubbleShowDuration, { scale: s.clone() }, { easing: backOut() })
            .call(() => { if (q.at(c.spot) === a && !a.leaving) q.speak(a, false, st.beats, st.squash, st.beatDuration); });
        const p = st.punch;
        for (let i = 0; i < st.beats; i++) {
            const dir = i % 2 === 0 ? 1 : -1;
            t = t.to(st.beatDuration / 2, { angle: st.angle * dir, scale: new Vec3(s.x * (1 + p), s.y * (1 + p), 1) }, { easing: quadOut })
                .to(st.beatDuration / 2, { angle: 0, scale: s.clone() }, { easing: sineInOut });
        }
        t.delay(st.hold)
            .to(this.bubbleHideDuration, { scale: new Vec3(0, 0, 1) }, { easing: backIn() })
            .call(() => this.stopTalk(c))
            .start();
    }

    /**
     * Bong bóng kiểu game gốc (angry_chat / thirty_chat 212x80): ảnh SIMPLE theo tỉ lệ, chữ nằm trong phần thân (trên đuôi).
     * Đặt ảnh, cỡ bong bóng = bubbleWidth × tỉ lệ ảnh, rồi đặt khung Label theo textInset + font / cỡ chữ.
     */
    private styleBubble(b: Node, frame: SpriteFrame | null) {
        const sp = this.spriteOf(b), ui = b.getComponent(UITransform);
        if (!sp || !ui || !frame) return;
        sp.spriteFrame = frame;
        sp.type = Sprite.Type.SIMPLE;
        sp.sizeMode = Sprite.SizeMode.CUSTOM;
        const o = frame.originalSize, w = this.bubbleWidth, h = w * o.height / o.width;
        ui.setContentSize(w, h);
        const label = this.labelOf(b);
        if (!label) return;
        const lu = label.getComponent(UITransform)!, k = this.textInset;
        const left = -ui.anchorX * w, bottom = -ui.anchorY * h;
        lu.setContentSize(w * (1 - 2 * k.x), h * (1 - k.y - k.z));
        label.node.setPosition(left + w / 2, bottom + h * k.z + lu.height / 2, 0);
        if (this.font) { label.font = this.font; label.useSystemFont = false; }
        label.fontSize = this.fontSize;
        label.lineHeight = this.fontSize + 2;
        label.overflow = Label.Overflow.SHRINK;
        label.horizontalAlign = Label.HorizontalAlign.CENTER;
        label.verticalAlign = Label.VerticalAlign.CENTER;
        label.enableWrapText = true;
    }

    /** Kết thúc lượt nói: ẩn bong bóng chat; restore = cho bong bóng order (nếu đang bật) bật lại về scale 1. */
    private stopTalk(c: SpotClock, restore = true) {
        c.talking = false;
        const bubble = this.bubbleOf(c.spot);
        if (bubble) { Tween.stopAllByTarget(bubble); bubble.active = false; bubble.angle = 0; }
        const panel = this.customers?.panelOf(c.spot);
        if (restore && panel && panel.node.active) {
            Tween.stopAllByTarget(panel.node);
            tween(panel.node).to(this.panelShowDuration, { scale: new Vec3(1, 1, 1) }, { easing: backOut() }).start();
        }
    }
}
