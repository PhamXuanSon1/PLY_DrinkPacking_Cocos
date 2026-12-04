import { _decorator, Component, Node, ParticleSystem2D } from 'cc';
import { PoolMember } from '../Pool/PoolMember';
import { World } from './World';
const { ccclass, property } = _decorator;

@ccclass('VFX')
export class VFX extends PoolMember {
    start() {

    }

    @property({ type: [ParticleSystem2D], tooltip: 'Các hệ hạt của hiệu ứng (node con), reset khi lấy ra từ pool' })
    particles: ParticleSystem2D[] = [];

    init() {
        this.particles.forEach((pt) => {
            pt.resetSystem();
        });
        setTimeout(() => {
            World.ins.despawn(this.node);
        }, 1000);
    }

    update(deltaTime: number) {
        
    }
}


