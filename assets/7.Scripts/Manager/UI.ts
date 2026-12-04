import { _decorator, Animation, Camera, Color, Component, Director, Enum, EventTouch, Label, misc, Node, ParticleSystem2D, PhysicsSystem, size, Size, Sprite, toDegree, Tween, tween, UITransform, v2, v3, Vec2, Vec3, view, Widget } from 'cc';
import { PointerController } from './PointerController';
import { Ply_SoundManager, FxType } from '../MyScript/ScriptTemplate/Ply_SoundManager';
import { Clock } from './Clock';
import { ipm } from './InputManager';
import { gc } from '../Tool/GameController';
const { ccclass, property } = _decorator;

export enum BindUIType {
    Left,
    Right,
    Top,
    Bottom
}

@ccclass("BindingUI")
export class BindingUI {
    @property([Node])
    binds: Node[] = [];

    @property({type: Enum(BindUIType)})
    type: BindUIType = BindUIType.Left;
}

export var ui: UI = null;

@ccclass('UI')
export class UI extends Component {

    @property(Camera)
    uiCam: Camera = null;
    @property(Camera)
    pCam: Camera = null;
    @property(Node)
    hand: Node = null!;
    @property({ type: Sprite, tooltip: 'Sprite bàn tay gợi ý (con của hand), reset màu trắng mỗi lần chạm' })
    handSprite: Sprite | null = null;
    @property(Node)
    endcard: Node = null!;
    @property(Node)
    winCard: Node = null!;
    win: boolean = false;

    resizeFuncs: Function[] = [];
    onStoreFuncs: Function[] = [];

    onLoad() {
        ui = this;
        
    } 
    bindingToStore() {
        PointerController.ins.unBindingEvent();
        ipm.offBinding();
        PointerController.ins.onStore();
    }

    /** Mở store và dừng game + tắt âm thanh (luật ra store, endcard). */
    openStore(...args: any) {

        gc?.redirectToStore();

        console.log('openStore');
        Ply_SoundManager.Ins?.stopAll();
    }

    /** Nút Download trong lúc chơi: chỉ mở store, quay lại game vẫn chơi tiếp, giữ nguyên âm thanh. */
    openStoreKeepPlaying(...args: any) {
        gc?.redirectToStore(false);
        console.log('openStore (keep playing)');
    }

    first: boolean = true;
    /** TutorialManager bật cờ này: lần chạm đầu không hiện fisrtOn, chờ tutorial xong gọi showFirstOn(). */
    deferFirstOn: boolean = false;
    firstMove() {
        if(this.first) {
            this.first = false;
            if (!this.deferFirstOn) this.showFirstOn();
            this.firstOff.forEach(node => { if (node?.isValid) node.active = false; });
        }
    }

    /** Hiện các node fisrtOn (logo, nút tải...). */
    showFirstOn() {
        this.deferFirstOn = false;
        this.fisrtOn.forEach(node => { if (node?.isValid) node.active = true; });
    }

    /** Ẩn các node fisrtOn (ví dụ khi endcard hiện); không để lần chạm đầu sau đó bật lại. */
    hideFirstOn() {
        this.first = false;
        this.deferFirstOn = false;
        this.fisrtOn.forEach(node => { if (node?.isValid) node.active = false; });
    }

    onLose() {
        if(this.endcard.active || this.winCard.active) return;
        this.offEnds.forEach(button => { if (button?.isValid) button.active = false; });
        this.offHand();
        this.endcard.active = true;
        this.bindingToStore();       
        Ply_SoundManager.Ins?.playFx(FxType.LevelLose);    
    }


    onWin() {
        if(this.endcard.active || this.winCard.active) return;
        this.offEnds.forEach(button => { if (button?.isValid) button.active = false; });
        this.offHand();
        this.winCard.active = true;
        this.bindingToStore();  
        Ply_SoundManager.Ins?.playFx(FxType.LevelWin);      
    }

    offHand() {
        this.hand.active = false;
    }


    @property(BindingUI)
    topNode: BindingUI = null!;
    @property(BindingUI)
    bottomNode: BindingUI = null!;
    @property(BindingUI)
    leftNode: BindingUI = null!;
    @property(BindingUI)
    rightNode: BindingUI = null!;      
    @property([BindingUI])
    bindings: BindingUI[] = [];

    getEdge(type: BindUIType) {
        switch(type) {
            case BindUIType.Top:
                return this.topNode.binds[0].getWorldPosition().y;
            case BindUIType.Bottom:
                return this.bottomNode.binds[0].getWorldPosition().y;
            case BindUIType.Left:
                return this.leftNode.binds[0].getWorldPosition().x;
            case BindUIType.Right:
                return this.rightNode.binds[0].getWorldPosition().x;
        }
    }

    bind() {
        let pos = this.uiCam.node.position.clone();
        {
            this.topNode.binds[0].position = this.topNode.binds[0].position.clone();
            this.topNode.binds[0].position = v3(this.topNode.binds[0].position.x + pos.x, 
            this.height + pos.y, 
            this.topNode.binds[0].position.z);

            this.bottomNode.binds[0].position = this.bottomNode.binds[0].position.clone();
            this.bottomNode.binds[0].position = v3(this.bottomNode.binds[0].position.x + pos.x, 
            -this.height + pos.y, 
            this.bottomNode.binds[0].position.z);

            this.leftNode.binds[0].position = this.leftNode.binds[0].position.clone();
            this.leftNode.binds[0].position = v3(-this.width + pos.x, 
            this.leftNode.binds[0].position.y + pos.y, 
            this.leftNode.binds[0].position.z);

            this.rightNode.binds[0].position = this.rightNode.binds[0].position.clone();
            this.rightNode.binds[0].position = v3(this.width + pos.x, 
            this.rightNode.binds[0].position.y + pos.y, 
            this.rightNode.binds[0].position.z);
        }


        // ⚠ Bỏ qua ô trống (null) trong binds: 1 ô null làm bind() văng lỗi
        //   "reading 'position'" và các binding phía sau (Left/Right...) không chạy.
        this.bindings.forEach(bind => {
            if (!bind) return;
            bind.binds.forEach(item => {
                if (!item || !item.isValid || !item.parent) return;
                item.position = item.position.clone();
                let pos = item.getWorldPosition();
                switch(bind.type) {
                    case BindUIType.Top:
                        pos.y = this.getEdge(bind.type);
                        break;
                    case BindUIType.Bottom:
                        pos.y = this.getEdge(bind.type);
                        break;
                    case BindUIType.Left:
                        pos.x = this.getEdge(bind.type);
                        break;
                    case BindUIType.Right:
                        pos.x = this.getEdge(bind.type);
                        break;
                }
                let lpos = item.parent.inverseTransformPoint(v3(), pos);
                item.position = lpos;
            })            
        })   
    }

    keepTap() {    
        if(this.current && this.hand.active) {
            this.handTap(this.current);
        }   
    }

    width: number = 0;
    height: number = 0;
    scale: number = 0;
    
    @property([Node])
    offButtons: Node[] = [];
    @property([Node])
    offEnds: Node[] = [];

    @property([Node])
    fisrtOn: Node[] = [];
    @property([Node])
    firstOff: Node[] = [];

    @property([Node])
    adaptUIs: Node[] = [];
    @property([Node])
    gameplays: Node[] = []

    @property([Node])
    portraitNodes: Node[] = [];
    @property([Node])
    landscapeNodes: Node[] = [];


    firstScale: boolean = false;
    resize(scale: number = this.scale) {
        this.scale = scale;
        let time = 0;
        this.height = this.uiCam.orthoHeight + 0;
        this.width = 1080/2350 * this.height * scale;  
        console.log(this.width / this.height, this.width, this.height);
        setTimeout(() => {            
            this.keepTap();          
        }, time);
        if(this.width / this.height < 1.5) {
            scale = misc.clampf(scale, 0, 1.1); 
            // ⚠ Bỏ qua ô trống (null) trong các mảng kéo thả ở Inspector, giống bind().
            this.portraitNodes.forEach((item) => {
                if (item?.isValid) item.active = true;
            });
            this.landscapeNodes.forEach((item) => {
                if (item?.isValid) item.active = false;
            });
            this.adaptUIs.forEach((item) => {
                if (item?.isValid) item.scale = v3(1, 1, 1);
            });
            this.gameplays.forEach((item) => {
                if (item?.isValid) item.scale = v3(1, 1, 1).multiplyScalar(scale);
            })      
        } else {
            this.portraitNodes.forEach((item) => {
                if (item?.isValid) item.active = false;
            });
            this.landscapeNodes.forEach((item) => {
                if (item?.isValid) item.active = true;
            });
            this.adaptUIs.forEach((item) => {
                if (item?.isValid) item.scale = v3(1, 1, 1).multiplyScalar(2);
            });
            this.gameplays.forEach((item) => {
                if (item?.isValid) item.scale = v3(1, 1, 1).multiplyScalar(1.1);
            })
        }
        this.bind();          
    }

    handTap(node: Node) {
        if(!node) return;
        this.current = node;
        this.hand.worldPosition = node.getWorldPosition();
        this.hand.active = true;
    }

    moveDir: number = 1;
    // @property(Node)
    startHand: Node = null!;
    // @property(Node)
    endHand: Node = null!;
    // @property(Node)
    current: Node = null!;
    cTween: Tween<any> = null!;
    hTween: Tween<any> = null!;
    isFirtMove: number = 0;
    delayTime: number = 0;
    moveHand() {
        if(!this.startHand || !this.endHand) return;
        let dt = this.delayTime;
        if(this.isFirtMove > 0) {
            this.isFirtMove--;
            dt = 0;
        }
        this.hTween = tween({t: 0})
        .delay(dt)
        .call(() => {
            this.handTap(this.startHand);
            const hand = this.hand;
            const child = this.handSprite;
            if (child) child.color = new Color(255, 255, 255, 255);
            // child.node.scale = v3(1, 1, 1).multiplyScalar(2);
            let pos = this.endHand.getWorldPosition();
            let delta = this.hand.worldPosition.clone().subtract(pos);
            
            if(this.moveDir == 0) {

                let p = v3(pos.x, this.hand.worldPosition.y,  this.hand.worldPosition.z);
                let time = delta.length() * 0.5;


                this.hTween = tween(this.hand)
                .delay(0.2)
                .to(time, {worldPosition: p}, {easing: 'smooth'})
                .call(() => {          
                    p = v3(this.hand.worldPosition.x,  this.hand.worldPosition.y, pos.z);
                    let time = delta.length() * 0.5;
                    this.hTween = tween(this.hand)
                    .to(time, {worldPosition: p}, {easing: 'smooth'})
                    .call(() => {
                        this.cTween = tween(child).delay(0.2).to(0.2, {color: new Color(255, 255, 255, 0)}, {easing: 'smooth'})
                        .call(() => {
                            this.moveHand();
                        })
                        .start();   
                    })
                    .start();
                })
                .start();

            } else if (this.moveDir == 1) {

                let p = v3(pos.x, pos.y, pos.z);
                let time = delta.length() / 1000;

                this.hTween = tween(this.hand)
                .delay(0.2)
                .to(time, {worldPosition: p}, {easing: 'smooth',
                    onUpdate(target, ratio) {
                    },
                })
                .call(() => {         
                    this.cTween = tween(child).delay(0.2).to(0.2, {}, {easing: 'smooth',
                        onUpdate(target, ratio) {
                            child.color = new Color(255, 255, 255, 255 * (1 - ratio));
                            
                        },
                    })
                    .call(() => {
                        this.moveHand();
                    })
                    .start();   
                })
                .start();

            }
        })
        .start();
    }

    start() {
        try {
            if(PlayableSDK.channel == "Google") {
                this.offButtons.forEach(node => node.active = false);
            }
        } catch (error) {

        }
    }

    update(dt: number) {
        let size = view.getVisibleSize();
        let scale = size.width/1080;
        if(scale != this.scale) {          
            this.resize(scale);
        }
    }
}


