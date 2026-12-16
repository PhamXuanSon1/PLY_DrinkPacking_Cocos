import { _decorator, CCObject, Color, Component, Graphics, Node, Sprite, UITransform, Vec3, view } from 'cc';
import { EDITOR } from 'cc/env';
import { Station } from './Station';
const { ccclass, property, executeInEditMode } = _decorator;

/** Tên node Graphics tạm vẽ gizmo trong editor (nằm ngoài cây prefab, không lưu). */
const GIZMO_NAME = '__MixBeltGizmo';

/**
 * MixBelt (port MixBelt.cs của scene demoMixBelt): băng chuyền ngang chở các trạm pha chạy từ trái sang phải.
 * Trạm chỉ nhận topping khi nằm trong vùng màn hình (inZone); ra quá exitX thì Board quyết định: trạm còn ly thì
 * quay về cuối hàng giữ nguyên ly, trạm trống nhận ly mới từ hàng chờ (hoặc bị bỏ khi hết ly).
 *
 * Vị trí trong scene: node MixBelt con của Board (thay MixStations của scene thường). Các Station_0..N dựng sẵn trong
 * prefab là con trực tiếp của node này (không clone lúc chạy). Toạ độ / thông số tính theo px local của node này
 * (1 unit Unity = 100 px). Board gọi build() / layout() / remove() và nghe onExited / onStationsChanged; Game gán edges.
 * Trong editor (showGizmo) vẽ: vùng nhận topping theo màn hình thiết kế (xanh), hai vạch cam = tâm trạm phải nằm giữa
 * mới nhận topping (enterLead / exitLead; exitLead = 0 thì vẽ dải `reach` vàng theo luật gốc), vạch enterX / exitX
 * (đỏ), đường ray, vị trí từng trạm lúc vào màn (vòng tròn, trạm 0 to nhất) và mũi tên chiều chạy. Không lưu vào scene.
 */
@ccclass('MixBelt')
@executeInEditMode
export class MixBelt extends Component {
    @property({ type: [Station], tooltip: 'Các Station_0..5 dựng sẵn (con trực tiếp của node này); trạm 0 đứng phải nhất lúc vào màn' }) stations: Station[] = [];
    @property({ tooltip: 'Khoảng cách giữa hai trạm liền nhau trên băng (px local)' }) spacing = 135;
    @property({ tooltip: 'Tốc độ băng chạy sang phải (px local / giây)' }) speed = 65;
    @property({ type: Node, group: 'Track', tooltip: 'Node con trực tiếp của MixBelt: vị trí X ban đầu của Station_0. Chọn TrackStart, nhấn W và kéo trục X.' }) trackStart: Node | null = null;
    @property({ type: Node, group: 'Track', tooltip: 'Node con trực tiếp của MixBelt: mốc bên trái khi trạm quay về cuối hàng. Chỉ dùng X local.' }) trackEnter: Node | null = null;
    @property({ type: Node, group: 'Track', tooltip: 'Node con trực tiếp của MixBelt: trạm vượt X này sẽ quay vòng / nhận ly mới. Chỉ dùng X local.' }) trackExit: Node | null = null;
    @property({ group: 'Track', visible(this: MixBelt) { return !this.trackStart; }, tooltip: 'X dự phòng khi chưa gán Track Start' }) startX = 206;
    @property({ group: 'Track', visible(this: MixBelt) { return !this.trackEnter; }, tooltip: 'X dự phòng khi chưa gán Track Enter' }) enterX = -360;
    @property({ group: 'Track', visible(this: MixBelt) { return !this.trackExit; }, tooltip: 'X dự phòng khi chưa gán Track Exit' }) exitX = 360;
    @property({ group: 'Zone', tooltip: 'Vùng nhận topping dự phòng khi không có camera (px local)' }) zoneMin = -140;
    @property({ group: 'Zone', tooltip: 'Vùng nhận topping dự phòng khi không có camera (px local)' }) zoneMax = 140;
    @property({ group: 'Zone', tooltip: 'Thu vùng nhận topping vào trong mép màn hình bấy nhiêu (px local)' }) screenInset = 50;
    @property({ group: 'Zone', tooltip: 'Luật gốc Unity (chỉ dùng khi exitLead = 0): trạm còn cách mép vùng ≤ bấy nhiêu (px local) vẫn tính là trong vùng' }) reach = 60;
    @property({ group: 'Zone', tooltip: 'Mép TRÁI (khi exitLead > 0): thời gian topping bay nhanh nhất (giây). Trạm chỉ nhận khi lúc topping tới, ly đã vào trọn trong màn hình' }) enterLead = 0.28;
    @property({ group: 'Zone', tooltip: 'Mép PHẢI: thời gian đón trước (giây). Trạm chỉ nhận topping nếu sau chừng này giây (≈ thời gian topping bay xa nhất + stagger) ly vẫn còn trong vùng; 0 = dùng reach như mép trái (luật gốc Unity)' }) exitLead = 0.6;
    @property({ group: 'Zone', tooltip: 'Nửa bề ngang ly / đĩa (px local): mép phải của ly phải còn trong vùng lúc topping hạ cánh' }) cupHalfWidth = 45;
    @property({ type: Node, group: 'Zone', tooltip: 'Tay nắm dưới ReceiveLeftEdge (con của MixBelt). X là độ lệch so với mép TRÁI màn hình: dương = vào trong. Kéo X bằng Move (W); gán cả hai tay nắm để thay luật Lead/Reach.' }) receiveStart: Node | null = null;
    @property({ type: Node, group: 'Zone', tooltip: 'Tay nắm dưới ReceiveRightEdge (con của MixBelt). X là độ lệch so với mép PHẢI màn hình: âm = vào trong. Vùng nhận tự bám theo màn hình khi đổi tỷ lệ.' }) receiveEnd: Node | null = null;
    @property({ type: Sprite, group: 'Belt', tooltip: 'Sprite dải băng (Sprite TILED theo chiều ngang) cuộn theo trạm; trống = không cuộn' }) belt: Sprite | null = null;
    @property({ group: 'Belt', tooltip: 'Chu kỳ hoạ tiết băng (px local); 0 = bề rộng ảnh × scale node băng' }) beltPeriod = 0;
    @property({ type: Node, group: 'Follow', tooltip: 'Bám theo node này (vd ServeCounter): giữ khoảng cách Y lúc dựng; phải cùng node cha' }) followY: Node | null = null;
    @property({ group: 'Gizmo', tooltip: 'Vẽ gizmo vùng nhận topping / enterX / exitX / vị trí trạm trong editor (không ảnh hưởng khi chơi)' }) showGizmo = true;
    @property({ group: 'Gizmo', tooltip: 'Bề ngang màn hình dùng để vẽ vùng nhận topping trong editor (px màn hình thiết kế); 0 = bề ngang đang thấy của view' }) gizmoScreenWidth = 0;

    /** Game gán: [mép trái, mép phải] màn hình theo world X; null = dùng zoneMin/zoneMax. */
    edges: (() => [number, number]) | null = null;
    /** Board gán: trạm s vừa qua exitX. */
    onExited: (s: number) => void = () => { };
    /** Board gán: có trạm quay vòng hoặc đổi vùng nhận, sau khi cập nhật toàn bộ vị trí. */
    onStationsChanged: () => void = () => { };
    /** Board gán: băng có được chạy không (hết game / khoá thao tác thì dừng). */
    canRun: () => boolean = () => true;
    /** Board gán: trạm s còn topping đang bay tới -> giữ ở exitX, chưa quay về cuối hàng (lưới an toàn khi lag frame). */
    holdAtExit: (s: number) => boolean = () => false;

    private xs: number[] = [];
    private alive: boolean[] = [];
    private zone: boolean[] = [];
    private baseY = 0;
    private built = false;
    private beltBase = new Vec3();
    private period = 0;
    private offset = 0;
    private followOffset = 0;
    private hasFollow = false;
    private tmp = new Vec3();
    /** Graphics vẽ gizmo (không đặt tên `gizmo`: editor dùng comp.gizmo riêng). */
    private gizmoGfx: Graphics | null = null;

    /** Game chỉ ghi đè trong tutorial; không di chuyển tay nắm đã setup trong editor. */
    startXOverride: number | null = null;
    get startPositionX() { return this.startXOverride ?? this.trackPointX(this.trackStart, this.startX); }
    get enterPositionX() { return this.trackPointX(this.trackEnter, this.enterX); }
    get exitPositionX() { return this.trackPointX(this.trackExit, this.exitX); }

    private trackPointX(point: Node | null, fallback: number): number {
        return point?.isValid && point.parent === this.node ? point.position.x : fallback;
    }

    get count() { return this.stations.length; }
    isAlive(s: number) { return s >= 0 && s < this.alive.length && this.alive[s]; }
    inZone(s: number) { return this.isAlive(s) && this.zone[s]; }

    onLoad() {
        if (EDITOR) return;
        if (this.stations.length === 0) console.error('[MixBelt] chưa kéo danh sách stations trong Inspector');
        if (this.followY && this.followY.parent === this.node.parent) {
            this.followOffset = this.node.position.y - this.followY.position.y;
            this.hasFollow = true;
        }
    }

    /** Chuẩn bị mảng trạng thái + dải băng (gọi lại được). Trả về danh sách trạm (cùng thứ tự chỉ số với Board.states). */
    build(): Station[] {
        if (this.built) return this.stations;
        this.built = true;
        this.baseY = this.stations[0] ? this.stations[0].node.position.y : 0;
        this.xs = this.stations.map(() => 0);
        this.alive = this.stations.map(() => false);
        this.zone = this.stations.map(() => false);
        this.initBelt();
        return this.stations;
    }

    /** Vào màn: `used` trạm đầu sống, đặt trạm i ở startX − i·spacing; còn lại ẩn. */
    layout(used: number) {
        for (let i = 0; i < this.stations.length; i++) {
            this.alive[i] = i < used;
            this.xs[i] = this.startPositionX - i * this.spacing;
            this.stations[i].node.active = this.alive[i];
            this.place(i);
        }
        this.refreshZone();
    }

    /** Bỏ trạm s khỏi băng (hết ly để cấp). */
    remove(s: number) {
        if (!this.isAlive(s)) return;
        this.alive[s] = false;
        this.zone[s] = false;
        this.stations[s].node.active = false;
    }

    update(dt: number) {
        if (EDITOR) { this.drawGizmo(); return; }
        if (!this.built || !this.canRun()) return;
        const dx = this.speed * dt;
        if (dx <= 0) {
            // Tutorial giữ trạm đứng yên, nhưng vùng nhận topping vẫn phải theo viewport sau khi Canvas cập nhật.
            if (this.refreshZone()) this.onStationsChanged();
            return;
        }
        this.setBelt(this.offset + dx);
        for (let i = 0; i < this.xs.length; i++) if (this.alive[i]) this.xs[i] += dx;
        let exited = false;
        for (let i = 0; i < this.xs.length; i++) {
            if (!this.alive[i] || this.xs[i] <= this.exitPositionX) continue;
            // còn topping bay tới: đứng chờ ở exitX (đã ngoài màn hình), hạ cánh xong mới quay về cuối hàng
            if (this.holdAtExit(i)) { this.xs[i] = this.exitPositionX; continue; }
            this.onExited(i);
            exited = true;
            // Board có thể đã remove() trạm này; còn sống thì quay về cuối hàng
            if (this.alive[i]) this.xs[i] = this.tailX(i);
        }
        for (let i = 0; i < this.xs.length; i++) if (this.alive[i]) this.place(i);
        const zoneChanged = this.refreshZone();
        if (exited || zoneChanged) this.onStationsChanged();
    }

    /** Giữ Y theo followY (quầy có thể bị responsive dời sau onLoad). */
    lateUpdate() {
        if (EDITOR) return;
        if (!this.hasFollow || !this.followY) return;
        const want = this.followY.position.y + this.followOffset;
        const p = this.node.position;
        if (Math.abs(p.y - want) > 1e-3) this.node.setPosition(p.x, want, p.z);
    }

    /** X cuối hàng cho trạm `skip`: trái nhất của các trạm còn lại − spacing, nhưng không quá enterX. */
    private tailX(skip: number): number {
        let min = Infinity;
        for (let i = 0; i < this.xs.length; i++) if (i !== skip && this.alive[i]) min = Math.min(min, this.xs[i]);
        return min === Infinity ? this.enterPositionX : Math.min(min - this.spacing, this.enterPositionX);
    }

    private place(i: number) {
        const n = this.stations[i].node;
        n.setPosition(this.xs[i], this.baseY, n.position.z);
    }

    /** Vùng nhận topping theo px local: mép màn hình (world) đổi sang local, thu vào screenInset. */
    zoneRange(): [number, number] {
        const e = this.edges ? this.edges() : null;
        if (!e) return [this.zoneMin, this.zoneMax];
        const y = this.node.worldPosition.y;
        const l = this.node.inverseTransformPoint(this.tmp, new Vec3(e[0], y, 0)).x;
        const r = this.node.inverseTransformPoint(this.tmp, new Vec3(e[1], y, 0)).x;
        return [Math.min(l, r) + this.screenInset, Math.max(l, r) - this.screenInset];
    }

    /**
     * X lớn nhất (px local) mà trạm còn được nhận topping ở mép phải: topping bay tới mất tối đa exitLead giây,
     * trong lúc đó băng chạy speed·exitLead, nên lúc hạ cánh ly phải còn nằm trọn trong màn hình:
     * x + speed·exitLead + cupHalfWidth ≤ mép phải màn hình (= max + screenInset).
     * exitLead = 0 thì giữ luật gốc (max + reach).
     */
    receiveMax(max: number): number {
        if (this.hasReceiveHandles()) return max + this.screenInset + this.receiveEnd!.position.x;
        return this.exitLead > 0 ? max + this.screenInset - this.speed * this.exitLead - this.cupHalfWidth : max + this.reach;
    }

    /** X nhỏ nhất (px local) để nhận topping ở mép trái: x − cupHalfWidth + speed·enterLead ≥ mép trái màn hình (= min − screenInset). */
    receiveMin(min: number): number {
        if (this.hasReceiveHandles()) return min - this.screenInset + this.receiveStart!.position.x;
        return this.exitLead > 0 ? min - this.screenInset + this.cupHalfWidth - this.speed * this.enterLead : min - this.reach;
    }

    private hasReceiveHandles(): boolean {
        return !!(this.receiveStart?.isValid && this.receiveEnd?.isValid
            && this.receiveStart.parent?.parent === this.node && this.receiveEnd.parent?.parent === this.node
            && this.receiveStart.parent !== this.receiveEnd.parent);
    }

    /** Hai node cha bám mép màn hình; X của tay nắm con lưu khoảng lệch do người dùng kéo. */
    private placeReceiveEdges(min: number, max: number) {
        if (!this.hasReceiveHandles()) return;
        const left = this.receiveStart!.parent!, right = this.receiveEnd!.parent!;
        const lx = min - this.screenInset, rx = max + this.screenInset;
        if (left.position.x !== lx) left.setPosition(lx, 0, 0);
        if (right.position.x !== rx) right.setPosition(rx, 0, 0);
    }

    private refreshZone(): boolean {
        const [min, max] = this.zoneRange();
        this.placeReceiveEdges(min, max);
        let changed = false;
        for (let i = 0; i < this.xs.length; i++) {
            const now = this.alive[i] && this.xs[i] >= this.receiveMin(min) && this.xs[i] <= this.receiveMax(max);
            if (now === this.zone[i]) continue;
            this.zone[i] = now;
            changed = true;
        }
        return changed;
    }

    /** Dải băng: nới rộng thêm một chu kỳ để dịch qua lại không lộ mép (như Unity InitBelt). */
    private initBelt() {
        const b = this.belt;
        if (!b || !b.spriteFrame) return;
        const ui = b.node.getComponent(UITransform)!;
        const sx = Math.abs(b.node.scale.x) || 1;
        this.period = this.beltPeriod > 0 ? this.beltPeriod : b.spriteFrame.originalSize.width * sx;
        this.beltBase = b.node.position.clone();
        ui.width += this.period / sx;
        this.setBelt(0);
    }

    private setBelt(offset: number) {
        this.offset = offset;
        const b = this.belt;
        if (!b || this.period <= 0) return;
        const p = this.period;
        const shift = ((offset % p) + p) % p - p * 0.5;
        b.node.setPosition(this.beltBase.x + shift, this.beltBase.y, this.beltBase.z);
    }

    onDisable() { if (EDITOR) this.clearGizmo(); }
    onDestroy() { if (EDITOR) this.clearGizmo(); }

    // ---------------- Gizmo (chỉ trong editor) ----------------

    private clearGizmo() {
        const n = this.gizmoGfx?.node;
        if (n && n.isValid) n.destroy();
        this.gizmoGfx = null;
    }

    /** Đặt cạnh MixBelt để editor không ghi node tạm vào mountedChildren khi Apply Prefab. */
    private ensureGizmo(): Graphics {
        if (this.gizmoGfx && this.gizmoGfx.isValid && this.gizmoGfx.node.parent === this.node.parent) return this.gizmoGfx;
        if (this.gizmoGfx && this.gizmoGfx.isValid) this.gizmoGfx.node.destroy();
        for (const c of this.node.children.slice()) if (c.name === GIZMO_NAME) c.destroy();
        const n = new Node(GIZMO_NAME);
        n.hideFlags |= CCObject.Flags.DontSave | CCObject.Flags.HideInHierarchy | CCObject.Flags.LockedInEditor;
        n.layer = this.node.layer;
        this.node.parent!.addChild(n);
        this.gizmoGfx = n.addComponent(Graphics);
        return this.gizmoGfx;
    }

    private drawGizmo() {
        if (!this.showGizmo || !this.enabledInHierarchy) { this.clearGizmo(); return; }
        const g = this.ensureGizmo();
        const n = g.node;
        n.setPosition(this.node.position);
        n.setRotation(this.node.rotation);
        n.setScale(this.node.scale);
        n.setSiblingIndex(this.node.getSiblingIndex() + 1);
        const ws = Math.abs(this.node.worldScale.x) || 1;
        const px = 1 / ws; // 1 px màn hình theo px local
        const y = this.stations[0] ? this.stations[0].node.position.y : 0;
        const plate = this.stations[0]?.plate?.node;
        const py = plate ? y + plate.position.y : y - 27; // ray đi qua đĩa
        const h = 220; // cao dải vẽ (px local)
        // vùng nhận topping = mép màn hình (thiết kế) thu vào screenInset, như zoneRange() lúc chạy
        const sw = this.gizmoScreenWidth > 0 ? this.gizmoScreenWidth : view.getVisibleSize().width;
        const cx = -this.node.worldPosition.x * px + (sw / 2) * px; // tâm màn hình theo X local (Canvas gốc ở góc trái)
        const half = (sw / 2) * px;
        const zoneLeft = cx - half + this.screenInset, zoneRight = cx + half - this.screenInset;
        this.placeReceiveEdges(zoneLeft, zoneRight);
        const zl = this.hasReceiveHandles() ? this.receiveMin(zoneLeft) : zoneLeft;
        const zr = this.hasReceiveHandles() ? this.receiveMax(zoneRight) : zoneRight;
        g.clear();
        g.lineWidth = 3 * px;
        // vùng nhận
        g.fillColor = new Color(60, 230, 90, 55);
        g.rect(zl, py - h / 2, zr - zl, h);
        g.fill();
        g.strokeColor = new Color(60, 230, 90, 255);
        g.rect(zl, py - h / 2, zr - zl, h);
        g.stroke();
        // biên reach: tâm trạm lọt vào hai dải vàng này vẫn tính là trong vùng
        g.strokeColor = new Color(255, 205, 50, 255);
        if (this.exitLead <= 0 && !this.hasReceiveHandles()) {
            g.rect(zl - this.reach, py - h / 2, this.reach, h);
            g.rect(zr, py - h / 2, this.reach, h);
            g.stroke();
        } else {
            // vạch cam: tâm trạm nằm giữa hai vạch này mới nhận topping (enterLead / exitLead)
            g.strokeColor = new Color(255, 140, 0, 255);
            g.lineWidth = 5 * px;
            for (const x of [this.receiveMin(zoneLeft), this.receiveMax(zoneRight)]) { g.moveTo(x, py - h * 0.6); g.lineTo(x, py + h * 0.6); }
            g.stroke();
            if (this.hasReceiveHandles()) {
                for (const handle of [this.receiveStart!, this.receiveEnd!]) {
                    g.circle(handle.parent!.position.x + handle.position.x, handle.position.y, 10 * px);
                }
                g.stroke();
            }
            g.lineWidth = 3 * px;
        }
        // enterX / exitX
        g.strokeColor = new Color(255, 60, 60, 255);
        g.lineWidth = 5 * px;
        for (const x of [this.enterPositionX, this.exitPositionX]) { g.moveTo(x, py - h * 0.7); g.lineTo(x, py + h * 0.7); }
        g.stroke();
        g.strokeColor = new Color(80, 190, 255, 255);
        g.moveTo(this.startPositionX, py - h * 0.6); g.lineTo(this.startPositionX, py + h * 0.6);
        g.circle(this.startPositionX, py, 12 * px);
        g.stroke();
        // ray + mũi tên chiều chạy (trái -> phải)
        g.lineWidth = 3 * px;
        g.strokeColor = new Color(80, 190, 255, 255);
        g.moveTo(this.enterPositionX, py); g.lineTo(this.exitPositionX, py);
        const ax = this.exitPositionX - 10, ah = 22;
        g.moveTo(ax - ah, py + ah * 0.6); g.lineTo(ax, py); g.lineTo(ax - ah, py - ah * 0.6);
        g.stroke();
        // vị trí từng trạm lúc vào màn: startX − i·spacing (trạm 0 vòng to nhất)
        for (let i = 0; i < this.stations.length; i++) {
            const x = this.startPositionX - i * this.spacing;
            g.strokeColor = i === 0 ? new Color(255, 255, 255, 255) : new Color(200, 200, 255, 200);
            g.circle(x, py, Math.max(10, 34 - i * 4));
            g.stroke();
        }
    }
}
