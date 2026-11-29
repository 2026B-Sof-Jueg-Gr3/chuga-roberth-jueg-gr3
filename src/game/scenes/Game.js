import { Scene } from 'phaser';
import {
    LEVEL_CONFIGS,
    completeLevel,
    loadProgress,
    setCurrentLevel
} from '../progress';

const PLAYFIELD_TOP = 72;
const PLAYFIELD_BOTTOM = 724;
const FINISH_LINE_Y = PLAYFIELD_TOP + 100;
const PLAYER_FRONT_OFFSET = 44;
const START_POSITION_Y = PLAYFIELD_BOTTOM - 72;
const FINISH_POSITION_Y = FINISH_LINE_Y + PLAYER_FRONT_OFFSET;
const FIRE_COOLDOWN = 0.16;
const BULLET_SPEED = 880;
const BULLET_DAMAGE = 50;
const BOSS_CORE_CRIT_DAMAGE = 70;

export class Game extends Scene
{
    constructor ()
    {
        super('Game');
    }

    init (data)
    {
        const progress = loadProgress();
        const requested = Number(data?.level) || progress.currentLevel || 1;
        this.level = Math.max(1, Math.min(progress.highestLevel, requested));
        this.progress = setCurrentLevel(this.level);
        this.levelConfig = LEVEL_CONFIGS[this.level];
        this.isBossLevel = this.levelConfig.type === 'boss';
        this.hasMachineGun = this.progress.hasMachineGun;
        this.hasDoubleShot = this.progress.hasDoubleShot;
        this.hasSlowBullets = this.progress.hasSlowBullets;
    }

    create ()
    {
        this.cameras.main.setBackgroundColor(this.isBossLevel ? '#080e18' : '#7ca371');

        // Core gameplay state
        this.elapsed = 0;
        this.lives = 3;
        this.hitCooldown = 0;
        this.gameOver = false;
        this.bossDying = false;
        this.fireCooldown = 0;
        this.dustTimer = 0;

        // Entity collections
        this.obstacles = [];
        this.trees = [];
        this.playerBullets = [];
        this.enemyProjectiles = [];
        this.bossLasers = [];
        this.bossDrones = [];
        this.particles = [];
        this.floatingTexts = [];

        // Race state (Levels 1 & 2)
        this.distance = 0;
        this.roadScroll = 0;
        this.curveBlend = 1;
        this.speed = this.isBossLevel ? 0 : this.levelConfig.baseSpeed;
        this.isOffRoad = false;
        this.finalStretch = false;
        this.obstacleTimer = 0.9;
        this.bestTime = this.progress.bestTimes[this.level] || null;

        // Boss state (Level 3)
        this.arenaScroll = 0;
        this.bossMaxHp = this.levelConfig.bossMaxHp || 20000;
        this.bossHp = this.bossMaxHp;
        this.bossX = 512;
        this.bossY = -120;
        this.bossTargetY = 186;
        this.bossEntering = true;
        this.bossPhase = 1;
        this.bossMoveTime = 0;
        this.bossAttackTimer = 1.6;
        this.bossAttackStep = 0;
        this.bossSlowTimer = 0;
        this.bossHitFlash = 0;

        this.keys = this.input.keyboard.addKeys('A,D,W,S,LEFT,RIGHT,UP,DOWN,J');

        // Background / world layer
        this.worldGraphics = this.add.graphics().setDepth(1);
        this.fxGraphics = this.add.graphics().setDepth(7);

        if (this.isBossLevel)
        {
            this.drawBossArena();
            this.createBoss();
        }
        else
        {
            this.drawCurvingRoad();
            this.createSideTrees();
            this.createFinishLine();
        }

        this.createPlayerCar();
        this.createHud();
        this.createResultOverlay();
        this.startRaceMusic();

        this.input.keyboard.on('keydown', () => {
            if (this.raceAudio && this.raceAudio.context.state === 'suspended')
            {
                this.raceAudio.context.resume().catch(() => {});
            }
        });
        this.input.on('pointerdown', () => {
            if (this.raceAudio && this.raceAudio.context.state === 'suspended')
            {
                this.raceAudio.context.resume().catch(() => {});
            }
        });

        this.events.once('shutdown', this.stopRaceMusic, this);
    }

    // =========================================================================
    // CURVING ROAD SYSTEM (LEVELS 1 & 2)
    // =========================================================================

    getCurveOffsetAtWorld (worldPos)
    {
        const startFade = Math.max(0, Math.min(1, (worldPos - 140) / 260));
        const cfg = this.levelConfig;
        const raw = Math.sin(worldPos * cfg.curveFrequency) * cfg.curveAmplitude
            + Math.sin(worldPos * cfg.secondaryFrequency + 1.25) * cfg.secondaryAmplitude;
        return raw * startFade * this.curveBlend;
    }

    getRoadCenterX (screenY)
    {
        const worldPos = this.roadScroll + (768 - screenY);
        const halfRoad = this.levelConfig.roadWidth / 2;
        const minCenter = halfRoad + 74;
        const maxCenter = 1024 - halfRoad - 74;
        return Math.max(minCenter, Math.min(maxCenter, 512 + this.getCurveOffsetAtWorld(worldPos)));
    }

    drawCurvingRoad ()
    {
        const g = this.worldGraphics;
        const theme = this.levelConfig.theme;
        const halfRoad = this.levelConfig.roadWidth / 2;
        const laneOffset = this.levelConfig.roadWidth / 6;

        g.clear();
        g.fillStyle(theme.grass, 1);
        g.fillRect(0, 0, 1024, 768);

        // Subtle scrolling terrain bands for clear speed sensation off-road
        const stripeStep = 72;
        const stripeOffset = this.roadScroll % (stripeStep * 2);
        g.fillStyle(theme.grassStripe, 1);
        for (let y = -stripeStep * 2 + stripeOffset; y < 780; y += stripeStep * 2)
        {
            g.fillRect(0, y, 1024, stripeStep);
        }

        const step = 16;
        for (let y0 = PLAYFIELD_TOP - 16; y0 < 768; y0 += step)
        {
            const y1 = y0 + step;
            const c0 = this.getRoadCenterX(y0);
            const c1 = this.getRoadCenterX(y1);
            const worldPos = this.roadScroll + (768 - y0);

            // Road shoulder
            this.fillQuad(g, theme.shoulder, 1,
                c0 - halfRoad - 22, y0,
                c0 + halfRoad + 22, y0,
                c1 + halfRoad + 22, y1,
                c1 - halfRoad - 22, y1
            );

            // Alternating racing curbs following the curve
            const curbColor = Math.floor(worldPos / 44) % 2 === 0 ? theme.curbA : theme.curbB;
            this.fillQuad(g, curbColor, 1,
                c0 - halfRoad - 13, y0,
                c0 - halfRoad, y0,
                c1 - halfRoad, y1,
                c1 - halfRoad - 13, y1
            );
            this.fillQuad(g, curbColor, 1,
                c0 + halfRoad, y0,
                c0 + halfRoad + 13, y0,
                c1 + halfRoad + 13, y1,
                c1 + halfRoad, y1
            );

            // Outer & inner asphalt
            this.fillQuad(g, theme.asphaltOuter, 1,
                c0 - halfRoad, y0,
                c0 + halfRoad, y0,
                c1 + halfRoad, y1,
                c1 - halfRoad, y1
            );
            this.fillQuad(g, theme.asphaltInner, 1,
                c0 - halfRoad + 10, y0,
                c0 + halfRoad - 10, y0,
                c1 + halfRoad - 10, y1,
                c1 - halfRoad + 10, y1
            );

            // Edge lines
            this.fillQuad(g, theme.edgeLine, 0.95,
                c0 - halfRoad + 9, y0,
                c0 - halfRoad + 14, y0,
                c1 - halfRoad + 14, y1,
                c1 - halfRoad + 9, y1
            );
            this.fillQuad(g, theme.edgeLine, 0.95,
                c0 + halfRoad - 14, y0,
                c0 + halfRoad - 9, y0,
                c1 + halfRoad - 9, y1,
                c1 + halfRoad - 14, y1
            );

            // Dashed lane dividers along the curve
            if (Math.floor(worldPos / 38) % 2 === 0)
            {
                this.fillQuad(g, theme.laneLine, 0.78,
                    c0 - laneOffset - 3, y0,
                    c0 - laneOffset + 3, y0,
                    c1 - laneOffset + 3, y1,
                    c1 - laneOffset - 3, y1
                );
                this.fillQuad(g, theme.laneLine, 0.78,
                    c0 + laneOffset - 3, y0,
                    c0 + laneOffset + 3, y0,
                    c1 + laneOffset + 3, y1,
                    c1 + laneOffset - 3, y1
                );
            }
        }
    }

    fillQuad (g, color, alpha, x0, y0, x1, y1, x2, y2, x3, y3)
    {
        g.fillStyle(color, alpha);
        g.beginPath();
        g.moveTo(x0, y0);
        g.lineTo(x1, y1);
        g.lineTo(x2, y2);
        g.lineTo(x3, y3);
        g.closePath();
        g.fillPath();
    }

    createSideTrees ()
    {
        for (let index = 0; index < 11; index += 1)
        {
            this.spawnTree(index * 76 - 40, 'left');
            this.spawnTree(index * 76 - 4, 'right');
        }
    }

    spawnTree (y, side)
    {
        const theme = this.levelConfig.theme;
        const edgeOffset = 46 + Math.random() * 145;
        const halfRoad = this.levelConfig.roadWidth / 2;
        const centerX = this.getRoadCenterX(y);
        const x = side === 'left'
            ? centerX - halfRoad - edgeOffset
            : centerX + halfRoad + edgeOffset;

        const tree = this.add.container(x, y).setDepth(2);
        const foliage = this.add.graphics();
        const greens = theme.treeGreens;
        foliage.fillStyle(0x5b442e, 1);
        foliage.fillRect(-5, 10, 10, 34);
        foliage.fillStyle(greens[Math.floor(Math.random() * greens.length)], 1);
        foliage.fillCircle(0, -4, 24);
        foliage.fillCircle(-14, 5, 17);
        foliage.fillCircle(15, 7, 16);
        foliage.fillStyle(theme.treeHighlight, 0.6);
        foliage.fillCircle(-7, -12, 8);
        tree.add(foliage);
        tree.setScale(0.55);

        this.trees.push({ view: tree, y, side, edgeOffset });
    }

    updateSideTrees (seconds, effectiveSpeed)
    {
        const halfRoad = this.levelConfig.roadWidth / 2;
        for (const tree of this.trees)
        {
            tree.y += effectiveSpeed * seconds;
            if (tree.y > 790)
            {
                tree.y = -45 - Math.random() * 80;
                tree.edgeOffset = 46 + Math.random() * 145;
            }
            const centerX = this.getRoadCenterX(tree.y);
            const x = tree.side === 'left'
                ? centerX - halfRoad - tree.edgeOffset
                : centerX + halfRoad + tree.edgeOffset;
            const scale = 0.52 + Math.max(0, tree.y) / 768 * 0.58;
            tree.view.setPosition(x, tree.y);
            tree.view.setScale(scale);
        }
    }

    createFinishLine ()
    {
        const roadWidth = this.levelConfig.roadWidth;
        const finishLine = this.add.container(512, FINISH_LINE_Y).setDepth(3).setVisible(false);
        const cols = Math.floor(roadWidth / 24);
        const tileW = roadWidth / cols;
        const startX = -roadWidth / 2 + tileW / 2;

        for (let col = 0; col < cols; col += 1)
        {
            for (let row = 0; row < 2; row += 1)
            {
                const color = (col + row) % 2 === 0 ? 0xf6f4e9 : 0x1d2329;
                finishLine.add(this.add.rectangle(startX + col * tileW, row * 22, tileW, 22, color));
            }
        }

        this.addFinishFlag(finishLine, -roadWidth / 2 - 6);
        this.addFinishFlag(finishLine, roadWidth / 2 + 6);
        this.finishLine = finishLine;
    }

    addFinishFlag (finishLine, x)
    {
        const flag = this.add.container(x, 22);
        const direction = x < 0 ? 1 : -1;
        flag.add([
            this.add.rectangle(0, -48, 5, 96, 0xf4f0dc),
            this.add.rectangle(direction * 28, -80, 68, 38, 0x36c39e).setStrokeStyle(2, 0xf4f0dc),
            this.add.text(direction * 28, -80, 'META', {
                fontFamily: 'Arial Black, Arial, sans-serif',
                fontSize: 13,
                color: '#ffffff'
            }).setOrigin(0.5)
        ]);
        finishLine.add(flag);
    }

    // =========================================================================
    // FUTURISTIC BOSS ARENA & BOSS CREATION (LEVEL 3)
    // =========================================================================

    drawBossArena ()
    {
        const g = this.worldGraphics;
        g.clear();

        // Deep futuristic metallic deck
        g.fillStyle(0x09101a, 1);
        g.fillRect(0, 0, 1024, 768);

        // Side energy walls
        g.fillStyle(0x101c2d, 1);
        g.fillRect(0, 0, 44, 768);
        g.fillRect(980, 0, 44, 768);
        g.fillStyle(0x28c7e8, 0.55);
        g.fillRect(42, 0, 3, 768);
        g.fillRect(979, 0, 3, 768);

        // Scrolling holographic cyber-grid
        const gridSize = 64;
        const offsetY = this.arenaScroll % gridSize;
        g.lineStyle(1, 0x1a3752, 0.72);
        for (let x = 64; x <= 960; x += gridSize)
        {
            g.beginPath();
            g.moveTo(x, PLAYFIELD_TOP);
            g.lineTo(x, PLAYFIELD_BOTTOM);
            g.strokePath();
        }
        for (let y = PLAYFIELD_TOP + offsetY; y <= PLAYFIELD_BOTTOM; y += gridSize)
        {
            g.beginPath();
            g.moveTo(44, y);
            g.lineTo(980, y);
            g.strokePath();
        }

        // Subtle central reactor lane lines
        g.lineStyle(2, 0x1e4a6b, 0.5);
        g.strokeRect(200, PLAYFIELD_TOP + 22, 624, PLAYFIELD_BOTTOM - PLAYFIELD_TOP - 44);
    }

    createBoss ()
    {
        const boss = this.add.container(this.bossX, this.bossY).setDepth(6);

        // Cryo slow-field aura (shown when hit by Slow Bullets artifact)
        this.bossCryoAura = this.add.circle(0, 0, 132, 0x5ef2ff, 0.16)
            .setStrokeStyle(3, 0x7ef7ff, 0.85)
            .setVisible(false);
        boss.add(this.bossCryoAura);

        // Rear plasma thruster glows
        this.bossThrusterLeft = this.add.rectangle(-68, -56, 26, 20, 0x3be0ff, 0.85);
        this.bossThrusterRight = this.add.rectangle(68, -56, 26, 20, 0x3be0ff, 0.85);
        boss.add([this.bossThrusterLeft, this.bossThrusterRight]);

        // Swept futuristic war-machine chassis built with graphics
        const hull = this.add.graphics();
        // Outer dark titanium wings
        hull.fillStyle(0x1b2432, 1);
        hull.lineStyle(2, 0x62d9ff, 0.9);
        hull.beginPath();
        hull.moveTo(-128, -20);
        hull.lineTo(-96, -54);
        hull.lineTo(96, -54);
        hull.lineTo(128, -20);
        hull.lineTo(116, 32);
        hull.lineTo(68, 48);
        hull.lineTo(-68, 48);
        hull.lineTo(-116, 32);
        hull.closePath();
        hull.fillPath();
        hull.strokePath();

        // Secondary angular armor plates
        hull.fillStyle(0x283649, 1);
        hull.lineStyle(2, 0xff5a3c, 0.85);
        hull.beginPath();
        hull.moveTo(-78, -44);
        hull.lineTo(78, -44);
        hull.lineTo(92, 16);
        hull.lineTo(48, 44);
        hull.lineTo(-48, 44);
        hull.lineTo(-92, 16);
        hull.closePath();
        hull.fillPath();
        hull.strokePath();

        // Forward pincer fins
        hull.fillStyle(0x121923, 1);
        hull.fillRect(-108, 12, 26, 38);
        hull.fillRect(82, 12, 26, 38);
        hull.fillStyle(0xff4c29, 0.95);
        hull.fillRect(-102, 42, 14, 10);
        hull.fillRect(88, 42, 14, 10);

        // Energy conduits across hull
        hull.lineStyle(3, 0x52e5a8, 0.75);
        hull.beginPath();
        hull.moveTo(-94, -12);
        hull.lineTo(-40, 2);
        hull.moveTo(94, -12);
        hull.lineTo(40, 2);
        hull.strokePath();

        boss.add(hull);

        // Twin side weapon pods
        boss.add([
            this.add.circle(-95, 20, 12, 0x101620).setStrokeStyle(2, 0xff5a3c),
            this.add.circle(95, 20, 12, 0x101620).setStrokeStyle(2, 0xff5a3c)
        ]);

        // Central pulsing Quantum Core (weak point for critical hits!)
        this.bossCoreOuter = this.add.circle(0, 4, 30, 0x101c28)
            .setStrokeStyle(3, 0xff4c29);
        this.bossCoreInner = this.add.circle(0, 4, 19, 0xff4c29, 0.92);
        this.bossCoreGlow = this.add.circle(0, 4, 9, 0xfff0b3, 1);
        boss.add([this.bossCoreOuter, this.bossCoreInner, this.bossCoreGlow]);

        // Tech label on hull
        boss.add(this.add.text(0, -32, 'AEGIS-OMEGA', {
            fontFamily: 'Arial Black, Arial, sans-serif',
            fontSize: 11,
            color: '#9ee9ff',
            letterSpacing: 2
        }).setOrigin(0.5));

        this.bossContainer = boss;

        // Boss entrance alert banner
        this.bossBanner = this.add.text(512, 340, '¡ALERTA! MÁQUINA FUTURISTA AEGIS-OMEGA\nDISPARA CON [J] PARA DESTRUIRLA (20,000 HP)', {
            fontFamily: 'Arial Black, Arial, sans-serif',
            fontSize: 22,
            color: '#ff6a4d',
            stroke: '#05080d',
            strokeThickness: 6,
            align: 'center',
            lineSpacing: 6
        }).setOrigin(0.5).setDepth(20);

        this.tweens.add({
            targets: this.bossBanner,
            alpha: 0,
            delay: 2400,
            duration: 700,
            onComplete: () => this.bossBanner.setVisible(false)
        });
    }

    // =========================================================================
    // PLAYER CAR & OBSTACLES
    // =========================================================================

    createCar (x, y, color, scale = 1)
    {
        const car = this.add.container(x, y).setScale(scale);
        car.add([
            this.add.rectangle(-25, -25, 12, 27, 0x15191d),
            this.add.rectangle(25, -25, 12, 27, 0x15191d),
            this.add.rectangle(-25, 25, 12, 27, 0x15191d),
            this.add.rectangle(25, 25, 12, 27, 0x15191d),
            this.add.rectangle(0, 0, 48, 76, color).setStrokeStyle(2, 0xffffff, 0.78),
            this.add.rectangle(0, -9, 34, 24, 0x9bd4dc).setStrokeStyle(2, 0xd7f0eb),
            this.add.rectangle(0, 21, 33, 14, 0x9b3733),
            this.add.rectangle(-14, -33, 9, 5, 0xfff0a3),
            this.add.rectangle(14, -33, 9, 5, 0xfff0a3)
        ]);
        return car;
    }

    createPlayerCar ()
    {
        this.playerX = 512;
        this.playerY = this.isBossLevel ? 610 : START_POSITION_Y;
        this.playerCar = this.createCar(this.playerX, this.playerY, 0x29b995, 1.12).setDepth(6);

        // Visual weapon mounts based on unlocked upgrades
        if (this.hasDoubleShot)
        {
            const tipColor = this.hasSlowBullets ? 0x5ef2ff : 0xffdf6b;
            this.playerCar.add([
                this.add.rectangle(-20, -34, 7, 22, 0x232d38).setStrokeStyle(1, 0x9fb4c7),
                this.add.rectangle(20, -34, 7, 22, 0x232d38).setStrokeStyle(1, 0x9fb4c7),
                this.add.rectangle(-20, -44, 5, 6, tipColor),
                this.add.rectangle(20, -44, 5, 6, tipColor)
            ]);
        }
        else if (this.hasMachineGun)
        {
            const tipColor = this.hasSlowBullets ? 0x5ef2ff : 0xffdf6b;
            this.playerCar.add([
                this.add.rectangle(0, -36, 8, 22, 0x232d38).setStrokeStyle(1, 0x9fb4c7),
                this.add.rectangle(0, -46, 6, 6, tipColor)
            ]);
        }

        if (this.hasSlowBullets)
        {
            this.playerCar.add(
                this.add.circle(0, 7, 13, 0x5ef2ff, 0.22).setStrokeStyle(2, 0x5ef2ff, 0.9)
            );
        }

        this.playerCar.add(this.add.text(0, 7, 'TR', {
            fontFamily: 'Arial Black, Arial, sans-serif',
            fontSize: 13,
            color: '#ffffff'
        }).setOrigin(0.5));
    }

    createCrate (x, y)
    {
        const crate = this.add.container(x, y);
        const g = this.add.graphics();
        // Tactical hazard wooden/armored crate
        g.fillStyle(0xb97a38, 1);
        g.lineStyle(3, 0x3b2814, 1);
        g.fillRect(-30, -24, 60, 48);
        g.strokeRect(-30, -24, 60, 48);
        // Inner planks & X bracing
        g.lineStyle(3, 0x6e471e, 1);
        g.beginPath();
        g.moveTo(-26, -20);
        g.lineTo(26, 20);
        g.moveTo(26, -20);
        g.lineTo(-26, 20);
        g.strokePath();
        // Corner steel bolts
        g.fillStyle(0x2d353e, 1);
        g.fillRect(-28, -22, 8, 8);
        g.fillRect(20, -22, 8, 8);
        g.fillRect(-28, 14, 8, 8);
        g.fillRect(20, 14, 8, 8);
        crate.add(g);
        return crate;
    }

    spawnObstacle ()
    {
        const cfg = this.levelConfig;
        const laneSpread = cfg.roadWidth / 3;
        const laneChoices = [-laneSpread, 0, laneSpread];
        const laneOffset = laneChoices[Math.floor(Math.random() * laneChoices.length)];
        const isCrate = Math.random() < cfg.crateChance;
        const isFastInterceptor = !isCrate && Math.random() < cfg.fastEnemyChance;

        const spawnY = -58;
        const spawnX = this.getRoadCenterX(spawnY) + laneOffset;
        const carPalette = isFastInterceptor
            ? [0xd9384a, 0x8e44ad]
            : [0xe85e51, 0x527fd0, 0xe7a943];
        const color = carPalette[Math.floor(Math.random() * carPalette.length)];

        const view = isCrate
            ? this.createCrate(spawnX, spawnY)
            : this.createCar(spawnX, spawnY, color, 0.9);
        view.setDepth(4);

        // Cryo tint ring (only visible when slowed)
        const slowRing = this.add.circle(0, 0, isCrate ? 36 : 46, 0x5ef2ff, 0.20)
            .setStrokeStyle(2, 0x5ef2ff, 0.9)
            .setVisible(false);
        view.add(slowRing);

        // Mini HP bar above obstacle
        const maxHp = isCrate ? cfg.crateHp : cfg.carHp;
        const barY = isCrate ? -34 : -48;
        const barWidth = isCrate ? 46 : 52;
        const hpBg = this.add.rectangle(0, barY, barWidth + 2, 7, 0x0b1016, 0.88);
        const hpFill = this.add.rectangle(-barWidth / 2, barY, barWidth, 5, isCrate ? 0xf2c14e : 0xff5a3c)
            .setOrigin(0, 0.5);
        hpBg.setVisible(false);
        hpFill.setVisible(false);
        view.add([hpBg, hpFill]);

        this.obstacles.push({
            kind: isCrate ? 'crate' : 'car',
            view,
            slowRing,
            hpBg,
            hpFill,
            barWidth,
            hp: maxHp,
            maxHp,
            x: spawnX,
            y: spawnY,
            laneOffset,
            width: isCrate ? 60 : 52,
            height: isCrate ? 48 : 76,
            drift: isCrate ? 0 : Math.random() * Math.PI * 2,
            driftAmount: isCrate ? 0 : (isFastInterceptor ? 18 : 6 + Math.random() * 8),
            carSpeed: isCrate ? 1.0 : (isFastInterceptor ? 1.18 : 0.94 + Math.random() * 0.12),
            slowTimer: 0
        });
    }

    // =========================================================================
    // HUD & OVERLAYS
    // =========================================================================

    createHud ()
    {
        // Top HUD bar
        this.add.rectangle(512, 36, 1024, 72, 0x0d151e, 0.94).setDepth(10);
        this.add.rectangle(512, 72, 1024, 2, this.isBossLevel ? 0xff4c29 : 0x5ce1c3, 0.65).setDepth(10);

        this.add.text(24, 14, 'TERRARUSH', {
            fontFamily: 'Arial Black, Arial, sans-serif',
            fontSize: 22,
            color: '#f3f5eb',
            letterSpacing: 3
        }).setDepth(11);
        this.add.text(25, 45, `${this.levelConfig.name}  ·  ${this.levelConfig.shortTitle.toUpperCase()}`, {
            fontFamily: 'Arial, sans-serif',
            fontSize: 11,
            color: this.isBossLevel ? '#ff7d63' : '#7ae3cc',
            letterSpacing: 1.5
        }).setDepth(11);

        if (this.isBossLevel)
        {
            // Boss HP bar in top center — NO TIMER in Level 3!
            this.bossNameText = this.add.text(512, 16, `JEFE: ${this.levelConfig.bossName}  ·  FASE 1`, {
                fontFamily: 'Arial Black, Arial, sans-serif',
                fontSize: 13,
                color: '#ff8266',
                letterSpacing: 2
            }).setOrigin(0.5, 0).setDepth(11);

            this.bossHpBarBg = this.add.rectangle(512, 46, 390, 18, 0x1a222c)
                .setStrokeStyle(1.5, 0xffffff, 0.35)
                .setDepth(11);
            this.bossHpBarFill = this.add.rectangle(512 - 193, 46, 386, 14, 0xff4c29)
                .setOrigin(0, 0.5)
                .setDepth(11);
            this.bossHpText = this.add.text(512, 46, `${this.bossHp} / ${this.bossMaxHp} HP`, {
                fontFamily: 'Arial Black, Arial, sans-serif',
                fontSize: 11,
                color: '#ffffff'
            }).setOrigin(0.5).setDepth(12);

            this.bossSlowTag = this.add.text(512, 84, '❄ JEFE RALENTIZADO', {
                fontFamily: 'Arial Black, Arial, sans-serif',
                fontSize: 12,
                color: '#5ef2ff',
                backgroundColor: '#0b1e29',
                padding: { x: 10, y: 4 }
            }).setOrigin(0.5, 0).setDepth(12).setVisible(false);

            this.livesText = this.add.text(994, 18, `VIDAS  ${this.lives}`, {
                fontFamily: 'Arial Black, Arial, sans-serif',
                fontSize: 19,
                color: '#f3a85e'
            }).setOrigin(1, 0).setDepth(11);

            this.weaponStatusText = this.add.text(994, 46, this.getWeaponHudLabel(), {
                fontFamily: 'Arial, sans-serif',
                fontSize: 11,
                color: this.hasSlowBullets ? '#5ef2ff' : '#8ce9d4',
                letterSpacing: 1
            }).setOrigin(1, 0).setDepth(11);
        }
        else
        {
            // Race HUD (Levels 1 & 2)
            this.distanceText = this.add.text(440, 14, `0 / ${this.levelConfig.distance} m`, {
                fontFamily: 'Arial Black, Arial, sans-serif',
                fontSize: 20,
                color: '#e5d28b'
            }).setOrigin(0.5, 0).setDepth(11);
            this.add.text(440, 44, 'DISTANCIA', {
                fontFamily: 'Arial, sans-serif',
                fontSize: 10,
                color: '#9db0b8',
                letterSpacing: 2.5
            }).setOrigin(0.5, 0).setDepth(11);

            this.speedText = this.add.text(606, 16, '100% VEL', {
                fontFamily: 'Arial Black, Arial, sans-serif',
                fontSize: 17,
                color: '#5ce1c3'
            }).setOrigin(0.5, 0).setDepth(11);
            this.speedSubText = this.add.text(606, 44, 'EN PISTA', {
                fontFamily: 'Arial, sans-serif',
                fontSize: 10,
                color: '#9db0b8',
                letterSpacing: 2
            }).setOrigin(0.5, 0).setDepth(11);

            this.livesText = this.add.text(802, 16, `VIDAS  ${this.lives}`, {
                fontFamily: 'Arial Black, Arial, sans-serif',
                fontSize: 18,
                color: '#f3a85e'
            }).setOrigin(1, 0).setDepth(11);

            this.weaponStatusText = this.add.text(802, 44, this.getWeaponHudLabel(), {
                fontFamily: 'Arial, sans-serif',
                fontSize: 11,
                color: this.hasMachineGun ? '#7ae3cc' : '#8695a0',
                letterSpacing: 1
            }).setOrigin(1, 0).setDepth(11);

            this.timeText = this.add.text(994, 14, '00:00.00', {
                fontFamily: 'Arial Black, Arial, sans-serif',
                fontSize: 21,
                color: '#5ce1c3'
            }).setOrigin(1, 0).setDepth(11);
            this.bestTimeText = this.add.text(994, 44, `RÉCORD  ${this.formatTime(this.bestTime)}`, {
                fontFamily: 'Arial, sans-serif',
                fontSize: 11,
                color: '#e5d28b'
            }).setOrigin(1, 0).setDepth(11);

            // Off-road warning banner
            this.offRoadBanner = this.add.text(512, 86, '⚠ FUERA DE PISTA  ·  VELOCIDAD REDUCIDA AL 50%', {
                fontFamily: 'Arial Black, Arial, sans-serif',
                fontSize: 13,
                color: '#ffd166',
                backgroundColor: '#2a160c',
                padding: { x: 14, y: 5 }
            }).setOrigin(0.5, 0).setDepth(15).setVisible(false);
        }

        // Bottom controls bar
        this.add.rectangle(512, 746, 1024, 44, 0x0d151e, 0.92).setDepth(10);
        const bottomHint = this.isBossLevel
            ? 'W A S D / FLECHAS: ESQUIVAR   ·   MANTÉN [J]: DISPARAR AL JEFE   ·   SIN LÍMITE DE TIEMPO'
            : (this.hasMachineGun
                ? 'W A S D / FLECHAS: CONDUCIR   ·   [J]: DISPARAR A CAJAS Y AUTOS   ·   FUERA DE PISTA: 50% VEL.'
                : 'W A S D / FLECHAS: CONDUCIR EN CURVAS   ·   FUERA DE PISTA: 50% VELOCIDAD   ·   META: 500 M');

        this.add.text(512, 746, bottomHint, {
            fontFamily: 'Arial, sans-serif',
            fontSize: 13,
            color: '#dce4eb',
            letterSpacing: 1
        }).setOrigin(0.5).setDepth(11);
    }

    getWeaponHudLabel ()
    {
        if (!this.hasMachineGun)
        {
            return 'ARMA: BLOQUEADA';
        }
        const gun = this.hasDoubleShot ? 'DOBLE CAÑÓN [J]' : 'METRALLETA [J]';
        return this.hasSlowBullets ? `${gun} · ❄ CRIO` : gun;
    }

    createResultOverlay ()
    {
        this.resultOverlay = this.add.container(0, 0).setDepth(30).setVisible(false);
        this.resultBackdrop = this.add.rectangle(512, 384, 1024, 768, 0x070c12, 0.84);
        this.resultCard = this.add.rectangle(512, 384, 700, 440, 0x101822, 0.96)
            .setStrokeStyle(2, 0x5ce1c3, 0.55);

        this.resultTitle = this.add.text(512, 224, '', {
            fontFamily: 'Arial Black, Arial, sans-serif',
            fontSize: 40,
            color: '#f3f5eb',
            letterSpacing: 2
        }).setOrigin(0.5);

        this.resultMessage = this.add.text(512, 286, '', {
            fontFamily: 'Arial, sans-serif',
            fontSize: 18,
            color: '#c2d0da',
            align: 'center',
            lineSpacing: 6
        }).setOrigin(0.5);

        // Reward/artifact callout panel
        this.rewardBox = this.add.rectangle(512, 382, 610, 96, 0x132730, 0.95)
            .setStrokeStyle(2, 0x5ce1c3, 0.85)
            .setVisible(false);
        this.rewardTitleText = this.add.text(512, 358, '', {
            fontFamily: 'Arial Black, Arial, sans-serif',
            fontSize: 18,
            color: '#5ce1c3',
            letterSpacing: 1.5
        }).setOrigin(0.5).setVisible(false);
        this.rewardDescText = this.add.text(512, 395, '', {
            fontFamily: 'Arial, sans-serif',
            fontSize: 14,
            color: '#dce8ef',
            align: 'center',
            wordWrap: { width: 570 }
        }).setOrigin(0.5).setVisible(false);

        // Primary action button (Next level on win OR Retry current level on loss)
        this.primaryBtn = this.add.rectangle(378, 496, 260, 56, 0x5ce1c3)
            .setInteractive({ useHandCursor: true });
        this.primaryBtnLabel = this.add.text(378, 496, 'REINTENTAR', {
            fontFamily: 'Arial Black, Arial, sans-serif',
            fontSize: 15,
            color: '#071410',
            letterSpacing: 1.5
        }).setOrigin(0.5);

        // Secondary action button (Replay or Main Menu)
        this.secondaryBtn = this.add.rectangle(646, 496, 220, 56, 0x1c2836)
            .setStrokeStyle(1.5, 0x5d768c)
            .setInteractive({ useHandCursor: true });
        this.secondaryBtnLabel = this.add.text(646, 496, 'MENÚ NIVELES', {
            fontFamily: 'Arial Black, Arial, sans-serif',
            fontSize: 14,
            color: '#e6eff5',
            letterSpacing: 1.5
        }).setOrigin(0.5);

        this.resultHint = this.add.text(512, 558, 'PULSA ESPACIO O R PARA CONTINUAR', {
            fontFamily: 'Arial, sans-serif',
            fontSize: 12,
            color: '#7c909e',
            letterSpacing: 1.5
        }).setOrigin(0.5);

        this.resultOverlay.add([
            this.resultBackdrop,
            this.resultCard,
            this.resultTitle,
            this.resultMessage,
            this.rewardBox,
            this.rewardTitleText,
            this.rewardDescText,
            this.primaryBtn,
            this.primaryBtnLabel,
            this.secondaryBtn,
            this.secondaryBtnLabel,
            this.resultHint
        ]);

        this.primaryAction = () => this.scene.restart({ level: this.level });
        this.secondaryAction = () => this.scene.start('MainMenu');

        this.primaryBtn.on('pointerover', () => this.primaryBtn.setAlpha(0.88));
        this.primaryBtn.on('pointerout', () => this.primaryBtn.setAlpha(1));
        this.primaryBtn.on('pointerup', () => this.primaryAction());

        this.secondaryBtn.on('pointerover', () => this.secondaryBtn.setFillStyle(0x27384b));
        this.secondaryBtn.on('pointerout', () => this.secondaryBtn.setFillStyle(0x1c2836));
        this.secondaryBtn.on('pointerup', () => this.secondaryAction());

        this.input.keyboard.on('keydown-SPACE', () => {
            if (this.gameOver)
            {
                this.primaryAction();
            }
        });
        this.input.keyboard.on('keydown-R', () => {
            if (this.gameOver)
            {
                this.scene.restart({ level: this.level });
            }
        });
    }

    // =========================================================================
    // MAIN UPDATE LOOP
    // =========================================================================

    update (_time, delta)
    {
        const seconds = Math.min(0.05, delta / 1000);
        this.updateParticles(seconds);
        this.updateFloatingTexts(seconds);

        if (this.gameOver)
        {
            return;
        }

        this.elapsed += seconds;
        this.hitCooldown = Math.max(0, this.hitCooldown - seconds);
        this.fireCooldown = Math.max(0, this.fireCooldown - seconds);

        if (this.isBossLevel)
        {
            this.updateBossLevel(seconds);
        }
        else
        {
            this.updateRaceLevel(seconds);
        }
    }

    // =========================================================================
    // RACE LEVEL UPDATE (LEVELS 1 & 2)
    // =========================================================================

    updateRaceLevel (seconds)
    {
        const cfg = this.levelConfig;
        this.speed = Math.min(cfg.maxSpeed, cfg.baseSpeed + this.elapsed * cfg.speedRamp);
        this.timeText.setText(this.formatTime(this.elapsed));

        // Check whether car is currently off-road
        const roadCenterAtPlayer = this.getRoadCenterX(this.playerY);
        const halfRoad = cfg.roadWidth / 2;
        this.isOffRoad = Math.abs(this.playerX - roadCenterAtPlayer) > (halfRoad - 14);
        const speedMultiplier = this.isOffRoad ? 0.5 : 1.0;

        // Visual & HUD feedback for off-road 50% speed reduction
        this.offRoadBanner.setVisible(this.isOffRoad);
        const speedPercent = this.isOffRoad ? 50 : 100;
        const kmh = Math.round((this.speed * speedMultiplier) * 0.42);
        this.speedText.setText(`${kmh} KM/H`);
        this.speedText.setColor(this.isOffRoad ? '#ff8b42' : '#5ce1c3');
        this.speedSubText.setText(this.isOffRoad ? `FUERA (${speedPercent}%)` : 'EN PISTA');
        this.speedSubText.setColor(this.isOffRoad ? '#ffd166' : '#9db0b8');

        // Movement (player can freely leave the road, at 50% speed when off-road!)
        const steerSpeed = 385 * speedMultiplier;
        const verticalSpeed = 310 * speedMultiplier;
        let steerDir = 0;

        if (this.keys.A.isDown || this.keys.LEFT.isDown)
        {
            this.playerX -= steerSpeed * seconds;
            steerDir -= 1;
        }
        if (this.keys.D.isDown || this.keys.RIGHT.isDown)
        {
            this.playerX += steerSpeed * seconds;
            steerDir += 1;
        }
        if (this.keys.W.isDown || this.keys.UP.isDown)
        {
            this.playerY -= verticalSpeed * seconds;
        }
        if (this.keys.S.isDown || this.keys.DOWN.isDown)
        {
            this.playerY += verticalSpeed * seconds;
        }

        // Allow driving off-road up to screen borders!
        this.playerX = Math.max(42, Math.min(982, this.playerX));
        this.playerY = Math.max(PLAYFIELD_TOP + 54, Math.min(START_POSITION_Y, this.playerY));

        const targetRotation = steerDir * 0.13 + (this.isOffRoad ? Math.sin(this.elapsed * 32) * 0.03 : 0);
        this.playerCar.setRotation(this.playerCar.rotation + (targetRotation - this.playerCar.rotation) * Math.min(1, seconds * 12));
        this.playerCar.setPosition(this.playerX, this.playerY);

        // Emit dirt/grass particles when off-road
        if (this.isOffRoad)
        {
            this.dustTimer -= seconds;
            if (this.dustTimer <= 0)
            {
                this.dustTimer = 0.055;
                this.spawnParticle(this.playerX - 18, this.playerY + 34, (Math.random() - 0.5) * 40, 110, 5, 0xb89c66, 0.35);
                this.spawnParticle(this.playerX + 18, this.playerY + 34, (Math.random() - 0.5) * 40, 110, 5, 0x6f8e59, 0.35);
            }
        }

        // Forward progress & curving road scroll
        const forwardInput = Number(this.keys.W.isDown || this.keys.UP.isDown)
            - Number(this.keys.S.isDown || this.keys.DOWN.isDown);
        const baseForward = Math.max(this.speed * 0.55, this.speed + forwardInput * 170);
        const effectiveSpeed = baseForward * speedMultiplier;

        if (this.finalStretch)
        {
            const range = Math.max(1, this.finalStretchStartY - FINISH_POSITION_Y);
            const prog = Math.max(0, Math.min(1, (this.finalStretchStartY - this.playerY) / range));
            this.distance = this.finalStretchStartDistance + (cfg.distance - this.finalStretchStartDistance) * prog;
            this.curveBlend = Math.max(0, this.curveBlend - seconds * 3.5);
        }
        else
        {
            this.distance = Math.min(cfg.distance, this.distance + (effectiveSpeed * seconds) / 36);
            this.roadScroll += effectiveSpeed * seconds;
            const progress = this.distance / cfg.distance;
            if (progress > 0.68)
            {
                this.curveBlend = Math.max(0, 1 - (progress - 0.68) / 0.12);
            }
        }

        this.distanceText.setText(`${Math.floor(this.distance)} / ${cfg.distance} m`);

        // Redraw curving road & roadside props
        this.drawCurvingRoad();
        this.updateFinishLine();

        if (!this.finalStretch)
        {
            this.updateSideTrees(seconds, effectiveSpeed);
            this.updateObstacles(seconds, effectiveSpeed);
        }

        // Shooting with J (if unlocked)
        this.handlePlayerShooting();
        this.updatePlayerBullets(seconds);
        this.checkRaceCollisions();

        if (this.lives <= 0)
        {
            this.endLevel(false, `Perdiste tus 3 vidas en el ${cfg.name}. Puedes reintentar este mismo nivel.`);
        }
        else if (this.finishLine.visible && this.playerY - PLAYER_FRONT_OFFSET <= FINISH_LINE_Y)
        {
            this.endLevel(true, `¡Cruzaste la meta del ${cfg.name}!`);
        }
    }

    updateFinishLine ()
    {
        const progress = Math.max(0, Math.min(1, this.distance / this.levelConfig.distance));
        const isFinalStretch = progress >= 0.8;
        this.finishLine.setVisible(this.finalStretch);

        if (isFinalStretch && !this.finalStretch)
        {
            this.finalStretch = true;
            this.curveBlend = 0;
            this.finishLine.setAlpha(0);
            this.finishLine.setVisible(true);
            this.tweens.add({
                targets: this.finishLine,
                alpha: 1,
                duration: 850,
                ease: 'Sine.easeOut'
            });
            this.finalStretchStartDistance = this.distance;
            this.finalStretchStartY = this.playerY;
            this.obstacles.forEach((o) => o.view.destroy());
            this.obstacles = [];
        }
    }

    updateObstacles (seconds, effectiveSpeed)
    {
        const cfg = this.levelConfig;
        this.obstacleTimer -= seconds;
        if (this.obstacleTimer <= 0)
        {
            this.spawnObstacle();
            this.obstacleTimer = Math.max(cfg.spawnMinInterval, cfg.spawnBaseInterval - this.elapsed * 0.01)
                + Math.random() * 0.32;
        }

        for (let i = this.obstacles.length - 1; i >= 0; i -= 1)
        {
            const obs = this.obstacles[i];
            if (obs.slowTimer > 0)
            {
                obs.slowTimer = Math.max(0, obs.slowTimer - seconds);
                obs.slowRing.setVisible(obs.slowTimer > 0);
            }

            const slowFactor = obs.slowTimer > 0 ? 0.52 : 1.0;
            const moveRate = obs.kind === 'crate'
                ? effectiveSpeed
                : effectiveSpeed * obs.carSpeed * slowFactor;
            obs.y += moveRate * seconds;

            const centerX = this.getRoadCenterX(obs.y);
            const driftSpeed = obs.slowTimer > 0 ? 1.1 : 2.3;
            obs.x = centerX + obs.laneOffset + Math.sin(this.elapsed * driftSpeed + obs.drift) * obs.driftAmount;
            obs.view.setPosition(obs.x, obs.y);

            if (obs.y > 790)
            {
                obs.view.destroy();
                this.obstacles.splice(i, 1);
            }
        }
    }

    checkRaceCollisions ()
    {
        if (this.hitCooldown > 0)
        {
            return;
        }

        const hitIndex = this.obstacles.findIndex((obs) =>
            Math.abs(this.playerX - obs.x) < obs.width / 2 + 24
            && Math.abs(this.playerY - obs.y) < obs.height / 2 + 37
        );
        if (hitIndex < 0)
        {
            return;
        }

        const [obs] = this.obstacles.splice(hitIndex, 1);
        this.spawnExplosion(obs.x, obs.y, obs.kind === 'crate' ? 0xe6a43b : 0xff5a3c, 12);
        obs.view.destroy();
        this.damagePlayer();
    }

    // =========================================================================
    // BOSS LEVEL UPDATE (LEVEL 3 — AEGIS-OMEGA, 20,000 HP, NO TIMER)
    // =========================================================================

    updateBossLevel (seconds)
    {
        this.arenaScroll += 155 * seconds;
        this.drawBossArena();

        // Full agile player movement in futuristic arena
        const moveSpeed = 395;
        let steerDir = 0;
        if (this.keys.A.isDown || this.keys.LEFT.isDown)
        {
            this.playerX -= moveSpeed * seconds;
            steerDir -= 1;
        }
        if (this.keys.D.isDown || this.keys.RIGHT.isDown)
        {
            this.playerX += moveSpeed * seconds;
            steerDir += 1;
        }
        if (this.keys.W.isDown || this.keys.UP.isDown)
        {
            this.playerY -= moveSpeed * 0.9 * seconds;
        }
        if (this.keys.S.isDown || this.keys.DOWN.isDown)
        {
            this.playerY += moveSpeed * 0.9 * seconds;
        }

        this.playerX = Math.max(76, Math.min(948, this.playerX));
        this.playerY = Math.max(300, Math.min(PLAYFIELD_BOTTOM - 46, this.playerY));
        this.playerCar.setPosition(this.playerX, this.playerY);
        this.playerCar.setRotation(this.playerCar.rotation + (steerDir * 0.14 - this.playerCar.rotation) * Math.min(1, seconds * 12));

        // Shooting & bullets
        if (!this.bossDying)
        {
            this.handlePlayerShooting();
        }
        this.updatePlayerBullets(seconds);

        // Boss logic
        if (!this.bossDying)
        {
            this.updateBossAI(seconds);
            this.updateEnemyProjectiles(seconds);
            this.updateBossLasers(seconds);
            this.updateBossDrones(seconds);
            this.checkBossPlayerCollisions();
        }

        if (this.lives <= 0 && !this.bossDying)
        {
            this.endLevel(false, `AEGIS-OMEGA resistió con ${this.bossHp} HP restantes.\nPuedes repetir el Nivel 3 de inmediato.`);
        }
    }

    updateBossAI (seconds)
    {
        // Update slow status from Cryo Bullets artifact
        if (this.bossSlowTimer > 0)
        {
            this.bossSlowTimer = Math.max(0, this.bossSlowTimer - seconds);
        }
        const isSlowed = this.bossSlowTimer > 0;
        const slowFactor = isSlowed ? 0.56 : 1.0;
        this.bossCryoAura.setVisible(isSlowed);
        this.bossSlowTag.setVisible(isSlowed);

        // Animate boss core pulse & thrusters
        const pulse = 1 + Math.sin(this.elapsed * (this.bossPhase * 4 + 3)) * 0.14;
        this.bossCoreInner.setScale(pulse);
        this.bossThrusterLeft.setScale(1, 0.8 + Math.random() * 0.55);
        this.bossThrusterRight.setScale(1, 0.8 + Math.random() * 0.55);

        if (this.bossHitFlash > 0)
        {
            this.bossHitFlash = Math.max(0, this.bossHitFlash - seconds);
            this.bossCoreOuter.setStrokeStyle(3, this.bossHitFlash > 0 ? 0xffffff : (this.bossPhase === 3 ? 0xff2e55 : 0xff4c29));
        }

        // Dramatic entrance
        if (this.bossEntering)
        {
            this.bossY += 170 * seconds;
            if (this.bossY >= this.bossTargetY)
            {
                this.bossY = this.bossTargetY;
                this.bossEntering = false;
            }
            this.bossContainer.setPosition(this.bossX, this.bossY);
            return;
        }

        // Phase transitions
        const newPhase = this.bossHp <= 6000 ? 3 : (this.bossHp <= 13000 ? 2 : 1);
        if (newPhase !== this.bossPhase)
        {
            this.bossPhase = newPhase;
            this.bossNameText.setText(`JEFE: ${this.levelConfig.bossName}  ·  FASE ${this.bossPhase}`);
            this.bossHpBarFill.setFillStyle(this.bossPhase === 3 ? 0xff244c : 0xff9f2e);
            this.cameras.main.shake(260, 0.008);
            this.spawnFloatingText(this.bossX, this.bossY + 60, `¡FASE ${this.bossPhase} ACTIVADA!`, '#ffd166', 22);
            this.playSfx('phase');
        }

        // Smooth patrol movement
        const moveRate = (0.78 + this.bossPhase * 0.24) * slowFactor;
        this.bossMoveTime += seconds * moveRate;
        this.bossX = 512 + Math.sin(this.bossMoveTime) * (270 + this.bossPhase * 22);
        this.bossY = this.bossTargetY + Math.sin(this.bossMoveTime * 1.9) * 26;
        this.bossContainer.setPosition(this.bossX, this.bossY);

        // Attack cadence (also slowed by Cryo Bullets!)
        this.bossAttackTimer -= seconds * slowFactor;
        if (this.bossAttackTimer <= 0)
        {
            this.executeBossAttack();
            const baseInterval = this.bossPhase === 1 ? 1.55 : (this.bossPhase === 2 ? 1.28 : 1.06);
            this.bossAttackTimer = baseInterval;
        }
    }

    executeBossAttack ()
    {
        const step = this.bossAttackStep;
        this.bossAttackStep += 1;

        if (this.bossPhase === 1)
        {
            if (step % 2 === 0)
            {
                this.fireBossAimedTurrets(295);
            }
            else
            {
                this.fireBossFan(5, 255);
            }
        }
        else if (this.bossPhase === 2)
        {
            if (step % 3 === 0)
            {
                this.fireBossAimedTurrets(330);
            }
            else if (step % 3 === 1)
            {
                this.fireBossFan(7, 275);
            }
            else
            {
                this.spawnBossLaser(this.playerX);
            }
        }
        else
        {
            if (step % 4 === 0)
            {
                this.fireBossFan(9, 290);
            }
            else if (step % 4 === 1)
            {
                this.spawnBossLaser(Math.max(120, this.playerX - 110));
                this.spawnBossLaser(Math.min(904, this.playerX + 110));
            }
            else if (step % 4 === 2)
            {
                this.fireBossAimedTurrets(355);
            }
            else if (this.bossDrones.length < 2)
            {
                this.spawnBossDrone(this.bossX - 140, this.bossY + 30);
                this.spawnBossDrone(this.bossX + 140, this.bossY + 30);
            }
            else
            {
                this.fireBossFan(7, 300);
            }
        }
    }

    fireBossAimedTurrets (speed)
    {
        const origins = [
            { x: this.bossX - 95, y: this.bossY + 36 },
            { x: this.bossX + 95, y: this.bossY + 36 }
        ];
        for (const origin of origins)
        {
            const angle = Math.atan2(this.playerY - origin.y, this.playerX - origin.x);
            this.spawnEnemyProjectile(origin.x, origin.y, Math.cos(angle) * speed, Math.sin(angle) * speed, 9, 0xff5a3c);
        }
        this.playSfx('bossShot');
    }

    fireBossFan (count, speed)
    {
        const spread = Math.PI * 0.62;
        const startAngle = Math.PI / 2 - spread / 2;
        for (let i = 0; i < count; i += 1)
        {
            const t = count === 1 ? 0.5 : i / (count - 1);
            const angle = startAngle + t * spread;
            this.spawnEnemyProjectile(
                this.bossX,
                this.bossY + 34,
                Math.cos(angle) * speed,
                Math.sin(angle) * speed,
                8,
                0xffb830
            );
        }
        this.playSfx('bossShot');
    }

    spawnEnemyProjectile (x, y, vx, vy, radius, color)
    {
        const view = this.add.circle(x, y, radius, color)
            .setStrokeStyle(2, 0xffffff, 0.85)
            .setDepth(6);
        this.enemyProjectiles.push({ view, x, y, vx, vy, radius });
    }

    updateEnemyProjectiles (seconds)
    {
        const slowFactor = this.bossSlowTimer > 0 ? 0.72 : 1.0;
        for (let i = this.enemyProjectiles.length - 1; i >= 0; i -= 1)
        {
            const p = this.enemyProjectiles[i];
            p.x += p.vx * slowFactor * seconds;
            p.y += p.vy * slowFactor * seconds;
            p.view.setPosition(p.x, p.y);

            if (p.y > 780 || p.y < 50 || p.x < 20 || p.x > 1004)
            {
                p.view.destroy();
                this.enemyProjectiles.splice(i, 1);
            }
        }
    }

    spawnBossLaser (targetX)
    {
        const clampedX = Math.max(90, Math.min(934, targetX));
        const warningRect = this.add.rectangle(clampedX, 430, 10, 620, 0xff3b30, 0.32).setDepth(5);
        const beamRect = this.add.rectangle(clampedX, 430, 34, 620, 0xff4c29, 0.92)
            .setStrokeStyle(3, 0xfff0c2)
            .setDepth(6)
            .setVisible(false);

        this.bossLasers.push({
            x: clampedX,
            warningRect,
            beamRect,
            timer: 0,
            warnDuration: 0.95,
            activeDuration: 0.42,
            firedSound: false
        });
    }

    updateBossLasers (seconds)
    {
        for (let i = this.bossLasers.length - 1; i >= 0; i -= 1)
        {
            const laser = this.bossLasers[i];
            laser.timer += seconds;

            if (laser.timer < laser.warnDuration)
            {
                const blink = 0.18 + Math.abs(Math.sin(laser.timer * 18)) * 0.42;
                laser.warningRect.setAlpha(blink);
            }
            else if (laser.timer < laser.warnDuration + laser.activeDuration)
            {
                laser.warningRect.setVisible(false);
                laser.beamRect.setVisible(true);
                if (!laser.firedSound)
                {
                    laser.firedSound = true;
                    this.playSfx('laser');
                    this.cameras.main.shake(110, 0.004);
                }
            }
            else
            {
                laser.warningRect.destroy();
                laser.beamRect.destroy();
                this.bossLasers.splice(i, 1);
            }
        }
    }

    spawnBossDrone (x, y)
    {
        const clampedX = Math.max(96, Math.min(928, x));
        const container = this.add.container(clampedX, y).setDepth(5);
        const body = this.add.circle(0, 0, 20, 0x223244).setStrokeStyle(2.5, 0xff5a3c);
        const eye = this.add.circle(0, 2, 8, 0xff4c29);
        const hpBg = this.add.rectangle(0, -30, 42, 6, 0x0b1016, 0.9);
        const hpFill = this.add.rectangle(-20, -30, 40, 4, 0xff5a3c).setOrigin(0, 0.5);
        container.add([body, eye, hpBg, hpFill]);

        this.bossDrones.push({
            view: container,
            hpFill,
            x: clampedX,
            y,
            hp: 100,
            maxHp: 100,
            shootTimer: 1.1,
            slowTimer: 0
        });
    }

    updateBossDrones (seconds)
    {
        for (let i = this.bossDrones.length - 1; i >= 0; i -= 1)
        {
            const d = this.bossDrones[i];
            if (d.slowTimer > 0)
            {
                d.slowTimer = Math.max(0, d.slowTimer - seconds);
            }
            const slowFactor = d.slowTimer > 0 ? 0.5 : 1.0;

            d.y += 68 * slowFactor * seconds;
            d.x += Math.sin(this.elapsed * 3 + i * 2) * 85 * slowFactor * seconds;
            d.x = Math.max(76, Math.min(948, d.x));
            d.view.setPosition(d.x, d.y);

            d.shootTimer -= seconds * slowFactor;
            if (d.shootTimer <= 0 && d.y < 520)
            {
                d.shootTimer = 1.65;
                this.spawnEnemyProjectile(d.x, d.y + 18, 0, 290, 7, 0xff7043);
            }

            if (d.y > 760)
            {
                d.view.destroy();
                this.bossDrones.splice(i, 1);
            }
        }
    }

    checkBossPlayerCollisions ()
    {
        if (this.hitCooldown > 0)
        {
            return;
        }

        // Boss hull collision
        if (Math.abs(this.playerX - this.bossX) < 130 && Math.abs(this.playerY - this.bossY) < 76)
        {
            this.damagePlayer();
            return;
        }

        // Enemy plasma bolts
        for (let i = this.enemyProjectiles.length - 1; i >= 0; i -= 1)
        {
            const p = this.enemyProjectiles[i];
            if (Math.abs(this.playerX - p.x) < p.radius + 22 && Math.abs(this.playerY - p.y) < p.radius + 34)
            {
                this.spawnExplosion(p.x, p.y, 0xff5a3c, 6);
                p.view.destroy();
                this.enemyProjectiles.splice(i, 1);
                this.damagePlayer();
                return;
            }
        }

        // Active vertical plasma lasers
        for (const laser of this.bossLasers)
        {
            if (laser.beamRect.visible && Math.abs(this.playerX - laser.x) < 34)
            {
                this.damagePlayer();
                return;
            }
        }

        // Mini-drones
        for (let i = this.bossDrones.length - 1; i >= 0; i -= 1)
        {
            const d = this.bossDrones[i];
            if (Math.abs(this.playerX - d.x) < 38 && Math.abs(this.playerY - d.y) < 48)
            {
                this.spawnExplosion(d.x, d.y, 0xff5a3c, 10);
                d.view.destroy();
                this.bossDrones.splice(i, 1);
                this.damagePlayer();
                return;
            }
        }
    }

    triggerBossDefeat ()
    {
        this.bossDying = true;
        this.bossHp = 0;
        this.updateBossHpHud();

        // Clear all active boss attacks immediately
        this.enemyProjectiles.forEach((p) => p.view.destroy());
        this.enemyProjectiles = [];
        this.bossLasers.forEach((l) => {
            l.warningRect.destroy();
            l.beamRect.destroy();
        });
        this.bossLasers = [];
        this.bossDrones.forEach((d) => d.view.destroy());
        this.bossDrones = [];

        this.playSfx('bossExplode');
        this.cameras.main.shake(900, 0.014);

        // Multi-burst explosion sequence
        for (let burst = 0; burst < 6; burst += 1)
        {
            this.time.delayedCall(burst * 170, () => {
                const ox = this.bossX + (Math.random() - 0.5) * 190;
                const oy = this.bossY + (Math.random() - 0.5) * 90;
                this.spawnExplosion(ox, oy, burst % 2 === 0 ? 0xff5a3c : 0x5ef2ff, 18);
                if (burst === 5)
                {
                    this.bossContainer.setVisible(false);
                    this.cameras.main.flash(420, 140, 240, 255);
                    this.endLevel(true, '¡Has destruido a la máquina futurista AEGIS-OMEGA!');
                }
            });
        }
    }

    updateBossHpHud ()
    {
        const ratio = Math.max(0, Math.min(1, this.bossHp / this.bossMaxHp));
        this.bossHpBarFill.width = Math.max(0, 386 * ratio);
        this.bossHpText.setText(`${Math.max(0, Math.ceil(this.bossHp))} / ${this.bossMaxHp} HP`);
    }

    // =========================================================================
    // SHOOTING & BULLET COLLISIONS (METRALLETA + DOBLE DISPARO + CRIO)
    // =========================================================================

    handlePlayerShooting ()
    {
        if (!this.hasMachineGun)
        {
            return;
        }
        if (this.keys.J.isDown && this.fireCooldown <= 0)
        {
            this.fireCooldown = FIRE_COOLDOWN;
            if (this.hasDoubleShot)
            {
                this.spawnPlayerBullet(this.playerX - 20, this.playerY - 46);
                this.spawnPlayerBullet(this.playerX + 20, this.playerY - 46);
            }
            else
            {
                this.spawnPlayerBullet(this.playerX, this.playerY - 48);
            }
            this.playSfx(this.hasSlowBullets ? 'cryoShot' : 'gunShot');
        }
    }

    spawnPlayerBullet (x, y)
    {
        const color = this.hasSlowBullets ? 0x5ef2ff : 0xffdf6b;
        const glowColor = this.hasSlowBullets ? 0xc2fbff : 0xffffff;
        const view = this.add.rectangle(x, y, 6, 20, color)
            .setStrokeStyle(1.5, glowColor)
            .setDepth(6);
        this.spawnParticle(x, y, (Math.random() - 0.5) * 30, -80, 4, color, 0.14);
        this.playerBullets.push({ view, x, y, damage: BULLET_DAMAGE });
    }

    updatePlayerBullets (seconds)
    {
        for (let i = this.playerBullets.length - 1; i >= 0; i -= 1)
        {
            const bullet = this.playerBullets[i];
            bullet.y -= BULLET_SPEED * seconds;
            bullet.view.setPosition(bullet.x, bullet.y);

            if (bullet.y < PLAYFIELD_TOP - 10)
            {
                bullet.view.destroy();
                this.playerBullets.splice(i, 1);
                continue;
            }

            let consumed = false;

            if (this.isBossLevel)
            {
                // Hit mini-drones (100 HP)
                for (let dIdx = this.bossDrones.length - 1; dIdx >= 0; dIdx -= 1)
                {
                    const drone = this.bossDrones[dIdx];
                    if (Math.abs(bullet.x - drone.x) < 26 && Math.abs(bullet.y - drone.y) < 26)
                    {
                        drone.hp -= bullet.damage;
                        if (this.hasSlowBullets)
                        {
                            drone.slowTimer = 2.5;
                        }
                        drone.hpFill.width = Math.max(0, 40 * (drone.hp / drone.maxHp));
                        this.spawnExplosion(bullet.x, bullet.y, this.hasSlowBullets ? 0x5ef2ff : 0xffdf6b, 4);
                        if (drone.hp <= 0)
                        {
                            this.spawnExplosion(drone.x, drone.y, 0xff5a3c, 14);
                            this.spawnFloatingText(drone.x, drone.y - 16, 'DRON DESTRUIDO', '#5ce1c3', 13);
                            drone.view.destroy();
                            this.bossDrones.splice(dIdx, 1);
                            this.playSfx('explode');
                        }
                        else
                        {
                            this.playSfx('hit');
                        }
                        consumed = true;
                        break;
                    }
                }

                // Hit Boss AEGIS-OMEGA (20,000 HP)
                if (!consumed && !this.bossDying
                    && Math.abs(bullet.x - this.bossX) < 126
                    && Math.abs(bullet.y - this.bossY) < 58)
                {
                    const isCoreCrit = Math.abs(bullet.x - this.bossX) < 36;
                    const dmg = isCoreCrit ? BOSS_CORE_CRIT_DAMAGE : bullet.damage;
                    this.bossHp = Math.max(0, this.bossHp - dmg);
                    this.bossHitFlash = 0.08;

                    if (this.hasSlowBullets)
                    {
                        this.bossSlowTimer = 2.6;
                    }

                    this.updateBossHpHud();
                    this.spawnExplosion(
                        bullet.x,
                        bullet.y,
                        this.hasSlowBullets ? 0x5ef2ff : (isCoreCrit ? 0xfff08a : 0xff8b42),
                        isCoreCrit ? 6 : 3
                    );

                    if (isCoreCrit && Math.random() < 0.35)
                    {
                        this.spawnFloatingText(bullet.x, bullet.y - 14, `-${dmg} CRIT`, '#fff08a', 13);
                    }
                    this.playSfx('hit');

                    if (this.bossHp <= 0)
                    {
                        this.triggerBossDefeat();
                    }
                    consumed = true;
                }
            }
            else
            {
                // Race Levels: Hit destructible cars (100 HP) & crates (50 HP)
                for (let oIdx = this.obstacles.length - 1; oIdx >= 0; oIdx -= 1)
                {
                    const obs = this.obstacles[oIdx];
                    if (Math.abs(bullet.x - obs.x) < obs.width / 2 + 8
                        && Math.abs(bullet.y - obs.y) < obs.height / 2 + 12)
                    {
                        obs.hp -= bullet.damage;
                        obs.hpBg.setVisible(true);
                        obs.hpFill.setVisible(true);
                        obs.hpFill.width = Math.max(0, obs.barWidth * (obs.hp / obs.maxHp));

                        if (this.hasSlowBullets)
                        {
                            obs.slowTimer = 2.8;
                            obs.slowRing.setVisible(true);
                        }

                        this.spawnExplosion(bullet.x, bullet.y, this.hasSlowBullets ? 0x5ef2ff : 0xffdf6b, 5);

                        if (obs.hp <= 0)
                        {
                            this.spawnExplosion(obs.x, obs.y, obs.kind === 'crate' ? 0xe6a43b : 0xff5a3c, 16);
                            this.spawnFloatingText(
                                obs.x,
                                obs.y - 16,
                                obs.kind === 'crate' ? 'CAJA DESTRUIDA' : 'AUTO DESTRUIDO',
                                '#5ce1c3',
                                13
                            );
                            obs.view.destroy();
                            this.obstacles.splice(oIdx, 1);
                            this.cameras.main.shake(90, 0.003);
                            this.playSfx('explode');
                        }
                        else
                        {
                            this.spawnFloatingText(obs.x, obs.y - 26, `-${bullet.damage}`, '#ffdf6b', 13);
                            this.playSfx('hit');
                        }
                        consumed = true;
                        break;
                    }
                }
            }

            if (consumed)
            {
                bullet.view.destroy();
                this.playerBullets.splice(i, 1);
            }
        }
    }

    damagePlayer ()
    {
        this.lives -= 1;
        this.livesText.setText(`VIDAS  ${Math.max(0, this.lives)}`);
        this.hitCooldown = 1.35;
        this.cameras.main.shake(190, 0.008);
        this.playSfx('playerHit');
        this.tweens.add({
            targets: this.playerCar,
            alpha: 0.25,
            duration: 95,
            yoyo: true,
            repeat: 5,
            onComplete: () => this.playerCar.setAlpha(1)
        });
    }

    // =========================================================================
    // PARTICLES & FLOATING TEXT
    // =========================================================================

    spawnParticle (x, y, vx, vy, radius, color, life)
    {
        this.particles.push({ x, y, vx, vy, radius, color, life, maxLife: life });
    }

    spawnExplosion (x, y, color, count = 12)
    {
        for (let i = 0; i < count; i += 1)
        {
            const angle = Math.random() * Math.PI * 2;
            const speed = 55 + Math.random() * 190;
            this.spawnParticle(
                x,
                y,
                Math.cos(angle) * speed,
                Math.sin(angle) * speed,
                3 + Math.random() * 4.5,
                i % 3 === 0 ? 0xffffff : color,
                0.24 + Math.random() * 0.24
            );
        }
    }

    updateParticles (seconds)
    {
        const g = this.fxGraphics;
        g.clear();
        for (let i = this.particles.length - 1; i >= 0; i -= 1)
        {
            const p = this.particles[i];
            p.life -= seconds;
            if (p.life <= 0)
            {
                this.particles.splice(i, 1);
                continue;
            }
            p.x += p.vx * seconds;
            p.y += p.vy * seconds;
            const alpha = Math.max(0, p.life / p.maxLife);
            g.fillStyle(p.color, alpha);
            g.fillCircle(p.x, p.y, p.radius * (0.4 + alpha * 0.6));
        }
    }

    spawnFloatingText (x, y, label, color = '#ffffff', fontSize = 14)
    {
        const text = this.add.text(x, y, label, {
            fontFamily: 'Arial Black, Arial, sans-serif',
            fontSize,
            color,
            stroke: '#060a10',
            strokeThickness: 4
        }).setOrigin(0.5).setDepth(16);
        this.floatingTexts.push({ view: text, life: 0.72, maxLife: 0.72 });
    }

    updateFloatingTexts (seconds)
    {
        for (let i = this.floatingTexts.length - 1; i >= 0; i -= 1)
        {
            const ft = this.floatingTexts[i];
            ft.life -= seconds;
            ft.view.y -= 44 * seconds;
            ft.view.setAlpha(Math.max(0, ft.life / ft.maxLife));
            if (ft.life <= 0)
            {
                ft.view.destroy();
                this.floatingTexts.splice(i, 1);
            }
        }
    }

    // =========================================================================
    // END LEVEL & REWARD FLOW
    // =========================================================================

    endLevel (won, message)
    {
        this.gameOver = true;
        this.stopRaceMusic();

        if (won)
        {
            const completion = completeLevel(this.level, this.isBossLevel ? null : this.elapsed);
            const updatedProgress = completion.progress;
            const best = updatedProgress.bestTimes[this.level];

            const titleMap = {
                1: '¡NIVEL 1 COMPLETADO!',
                2: '¡NIVEL 2 COMPLETADO!',
                3: '¡JEFE DESTRUIDO!'
            };
            this.resultTitle.setText(titleMap[this.level]);
            this.resultTitle.setColor(this.level === 3 ? '#5ef2ff' : '#5ce1c3');
            this.resultCard.setStrokeStyle(2, this.level === 3 ? 0x5ef2ff : 0x5ce1c3, 0.85);

            if (this.isBossLevel)
            {
                this.resultMessage.setText(message);
            }
            else
            {
                this.resultMessage.setText(
                    `${message}\nTiempo: ${this.formatTime(this.elapsed)}  ·  Récord: ${this.formatTime(best)}`
                );
            }

            // Show reward / artifact callout
            const rewardAccent = this.level === 3 ? 0x5ef2ff : (this.level === 2 ? 0xf2c14e : 0x5ce1c3);
            const rewardTextColor = this.level === 3 ? '#5ef2ff' : (this.level === 2 ? '#ffd166' : '#5ce1c3');
            this.rewardBox.setStrokeStyle(2, rewardAccent, 0.9).setVisible(true);
            this.rewardTitleText.setText(`★ ${completion.rewardTitle}`).setColor(rewardTextColor).setVisible(true);
            this.rewardDescText.setText(completion.rewardDesc).setVisible(true);

            if (this.level < 3)
            {
                const nextLevel = this.level + 1;
                this.primaryBtn.setFillStyle(nextLevel === 3 ? 0xff5a3c : 0x5ce1c3);
                this.primaryBtnLabel.setText(nextLevel === 3 ? 'IR AL NIVEL 3 (JEFE)' : `SIGUIENTE: NIVEL ${nextLevel}`);
                this.primaryBtnLabel.setColor(nextLevel === 3 ? '#ffffff' : '#071410');
                this.primaryAction = () => this.scene.start('Game', { level: nextLevel });

                this.secondaryBtnLabel.setText(`REPETIR NIVEL ${this.level}`);
                this.secondaryAction = () => this.scene.restart({ level: this.level });
                this.resultHint.setText('ESPACIO: SIGUIENTE NIVEL   ·   R: REPETIR ESTE NIVEL');
            }
            else
            {
                this.primaryBtn.setFillStyle(0x5ef2ff);
                this.primaryBtnLabel.setText('MENÚ DE NIVELES');
                this.primaryBtnLabel.setColor('#071410');
                this.primaryAction = () => this.scene.start('MainMenu');

                this.secondaryBtnLabel.setText('REJUGAR JEFE (CRIO)');
                this.secondaryAction = () => this.scene.restart({ level: 3 });
                this.resultHint.setText('ESPACIO: MENÚ DE NIVELES   ·   R: VOLVER A ENFRENTAR AL JEFE');
            }
        }
        else
        {
            this.resultTitle.setText('MISIÓN FALLIDA');
            this.resultTitle.setColor('#ff6a4d');
            this.resultCard.setStrokeStyle(2, 0xff5a3c, 0.75);
            this.resultMessage.setText(message);
            this.rewardBox.setVisible(false);
            this.rewardTitleText.setVisible(false);
            this.rewardDescText.setVisible(false);

            this.primaryBtn.setFillStyle(0x5ce1c3);
            this.primaryBtnLabel.setText(`REINTENTAR NIVEL ${this.level}`);
            this.primaryBtnLabel.setColor('#071410');
            this.primaryAction = () => this.scene.restart({ level: this.level });

            this.secondaryBtnLabel.setText('MENÚ DE NIVELES');
            this.secondaryAction = () => this.scene.start('MainMenu');
            this.resultHint.setText(`ESPACIO o R: REPETIR EL NIVEL ${this.level}`);
        }

        this.resultOverlay.setVisible(true);
    }

    formatTime (seconds)
    {
        if (seconds === null || seconds === undefined || !Number.isFinite(seconds))
        {
            return '--:--.--';
        }
        const totalCentiseconds = Math.floor(seconds * 100);
        const minutes = Math.floor(totalCentiseconds / 6000);
        const wholeSeconds = Math.floor(totalCentiseconds / 100) % 60;
        const centiseconds = totalCentiseconds % 100;
        return `${String(minutes).padStart(2, '0')}:${String(wholeSeconds).padStart(2, '0')}.${String(centiseconds).padStart(2, '0')}`;
    }

    // =========================================================================
    // PROCEDURAL AUDIO (MUSIC + COMBAT SFX)
    // =========================================================================

    startRaceMusic ()
    {
        const AudioContextConstructor = window.AudioContext || window.webkitAudioContext;
        if (!AudioContextConstructor)
        {
            return;
        }

        const context = new AudioContextConstructor();
        const masterGain = context.createGain();
        masterGain.gain.value = 0.14;
        masterGain.connect(context.destination);

        const noiseBuffer = context.createBuffer(1, Math.ceil(context.sampleRate * 0.12), context.sampleRate);
        const noise = noiseBuffer.getChannelData(0);
        for (let index = 0; index < noise.length; index += 1)
        {
            noise[index] = Math.random() * 2 - 1;
        }

        this.raceAudio = {
            context,
            masterGain,
            noiseBuffer,
            nextNoteTime: context.currentTime + 0.05,
            step: 0,
            timer: null
        };
        context.resume().catch(() => {});
        this.raceAudio.timer = window.setInterval(() => this.scheduleRaceMusic(), 50);
    }

    scheduleRaceMusic ()
    {
        const audio = this.raceAudio;
        if (!audio || audio.context.state !== 'running')
        {
            return;
        }

        const bpm = this.isBossLevel ? 148 : (this.level === 2 ? 140 : 132);
        const eighthNote = 60 / bpm / 2;
        if (audio.nextNoteTime < audio.context.currentTime - 0.1)
        {
            audio.nextNoteTime = audio.context.currentTime + 0.05;
        }

        const melody = this.isBossLevel
            ? [64, 67, 70, 67, 64, 62, 64, 71, 64, 67, 72, 70, 67, 64, 62, 60]
            : [76, 79, 83, 79, 81, 84, 83, 79, 76, 79, 84, 86, 83, 81, 79, 74];
        const bass = this.isBossLevel
            ? [40, 40, 43, 40, 38, 38, 41, 40, 40, 40, 45, 43, 38, 38, 36, 39]
            : [45, 45, 52, 52, 41, 41, 48, 48, 43, 43, 50, 50, 40, 40, 47, 47];

        while (audio.nextNoteTime < audio.context.currentTime + 0.15)
        {
            const step = audio.step % 16;
            const time = audio.nextNoteTime;

            this.playMusicTone(audio, bass[step], time, eighthNote * 1.7, 0.12, 'triangle');
            this.playMusicTone(audio, melody[step], time, eighthNote * 0.78, 0.07, 'sawtooth');
            if (step % 4 === 0)
            {
                this.playMusicKick(audio, time);
            }
            if (step % 4 === 2)
            {
                this.playMusicHat(audio, time);
            }

            audio.step += 1;
            audio.nextNoteTime += eighthNote;
        }
    }

    playSfx (kind)
    {
        const audio = this.raceAudio;
        if (!audio || audio.context.state !== 'running')
        {
            return;
        }
        const ctx = audio.context;
        const now = ctx.currentTime;

        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.connect(gain);
        gain.connect(audio.masterGain);

        if (kind === 'gunShot' || kind === 'cryoShot')
        {
            osc.type = kind === 'cryoShot' ? 'sine' : 'square';
            osc.frequency.setValueAtTime(kind === 'cryoShot' ? 980 : 620, now);
            osc.frequency.exponentialRampToValueAtTime(kind === 'cryoShot' ? 320 : 190, now + 0.07);
            gain.gain.setValueAtTime(0.14, now);
            gain.gain.exponentialRampToValueAtTime(0.001, now + 0.075);
            osc.start(now);
            osc.stop(now + 0.08);
        }
        else if (kind === 'hit')
        {
            osc.type = 'triangle';
            osc.frequency.setValueAtTime(240, now);
            osc.frequency.exponentialRampToValueAtTime(95, now + 0.05);
            gain.gain.setValueAtTime(0.12, now);
            gain.gain.exponentialRampToValueAtTime(0.001, now + 0.055);
            osc.start(now);
            osc.stop(now + 0.06);
        }
        else if (kind === 'explode' || kind === 'bossExplode')
        {
            const dur = kind === 'bossExplode' ? 0.5 : 0.18;
            osc.type = 'sawtooth';
            osc.frequency.setValueAtTime(140, now);
            osc.frequency.exponentialRampToValueAtTime(32, now + dur);
            gain.gain.setValueAtTime(0.28, now);
            gain.gain.exponentialRampToValueAtTime(0.001, now + dur);
            osc.start(now);
            osc.stop(now + dur + 0.02);
        }
        else if (kind === 'bossShot')
        {
            osc.type = 'sawtooth';
            osc.frequency.setValueAtTime(340, now);
            osc.frequency.exponentialRampToValueAtTime(120, now + 0.14);
            gain.gain.setValueAtTime(0.14, now);
            gain.gain.exponentialRampToValueAtTime(0.001, now + 0.15);
            osc.start(now);
            osc.stop(now + 0.16);
        }
        else if (kind === 'laser')
        {
            osc.type = 'sawtooth';
            osc.frequency.setValueAtTime(540, now);
            osc.frequency.exponentialRampToValueAtTime(180, now + 0.28);
            gain.gain.setValueAtTime(0.22, now);
            gain.gain.exponentialRampToValueAtTime(0.001, now + 0.3);
            osc.start(now);
            osc.stop(now + 0.32);
        }
        else if (kind === 'playerHit' || kind === 'phase')
        {
            osc.type = 'square';
            osc.frequency.setValueAtTime(kind === 'phase' ? 420 : 180, now);
            osc.frequency.exponentialRampToValueAtTime(kind === 'phase' ? 780 : 65, now + 0.22);
            gain.gain.setValueAtTime(0.24, now);
            gain.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
            osc.start(now);
            osc.stop(now + 0.25);
        }
    }

    playMusicTone (audio, midiNote, time, duration, volume, waveform)
    {
        const oscillator = audio.context.createOscillator();
        const gain = audio.context.createGain();
        oscillator.type = waveform;
        oscillator.frequency.value = 440 * Math.pow(2, (midiNote - 69) / 12);
        gain.gain.setValueAtTime(0.0001, time);
        gain.gain.exponentialRampToValueAtTime(volume, time + 0.025);
        gain.gain.exponentialRampToValueAtTime(0.0001, time + duration);
        oscillator.connect(gain);
        gain.connect(audio.masterGain);
        oscillator.start(time);
        oscillator.stop(time + duration + 0.02);
    }

    playMusicKick (audio, time)
    {
        const oscillator = audio.context.createOscillator();
        const gain = audio.context.createGain();
        oscillator.type = 'sine';
        oscillator.frequency.setValueAtTime(115, time);
        oscillator.frequency.exponentialRampToValueAtTime(42, time + 0.14);
        gain.gain.setValueAtTime(0.32, time);
        gain.gain.exponentialRampToValueAtTime(0.0001, time + 0.17);
        oscillator.connect(gain);
        gain.connect(audio.masterGain);
        oscillator.start(time);
        oscillator.stop(time + 0.18);
    }

    playMusicHat (audio, time)
    {
        const source = audio.context.createBufferSource();
        const filter = audio.context.createBiquadFilter();
        const gain = audio.context.createGain();
        source.buffer = audio.noiseBuffer;
        filter.type = 'highpass';
        filter.frequency.value = 7500;
        gain.gain.setValueAtTime(0.0001, time);
        gain.gain.exponentialRampToValueAtTime(0.04, time + 0.004);
        gain.gain.exponentialRampToValueAtTime(0.0001, time + 0.045);
        source.connect(filter);
        filter.connect(gain);
        gain.connect(audio.masterGain);
        source.start(time);
        source.stop(time + 0.05);
    }

    stopRaceMusic ()
    {
        const audio = this.raceAudio;
        if (!audio)
        {
            return;
        }
        this.raceAudio = null;
        window.clearInterval(audio.timer);
        audio.masterGain.gain.setTargetAtTime(0.0001, audio.context.currentTime, 0.04);
        audio.context.close().catch(() => {});
    }
}
