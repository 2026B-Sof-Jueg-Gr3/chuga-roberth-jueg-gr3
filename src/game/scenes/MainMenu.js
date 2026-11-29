import { Scene } from 'phaser';
import { LEVEL_CONFIGS, loadProgress, resetProgress, setCurrentLevel } from '../progress';

export class MainMenu extends Scene
{
    constructor ()
    {
        super('MainMenu');
    }

    create ()
    {
        this.progress = loadProgress();
        this.selectedLevel = this.progress.currentLevel;

        this.drawCurvedBackdrop();
        this.add.rectangle(512, 384, 1024, 768, 0x070c12, 0.80);

        // Top accent bar and title
        this.add.rectangle(512, 84, 96, 4, 0xff4c29);
        this.add.text(512, 134, 'TERRARUSH', {
            fontFamily: 'Arial Black, Arial, sans-serif',
            fontSize: 60,
            color: '#f4f8fb',
            letterSpacing: 6
        }).setOrigin(0.5);

        this.subtitleText = this.add.text(512, 188, '', {
            fontFamily: 'Arial, sans-serif',
            fontSize: 16,
            color: '#6ce6cb',
            letterSpacing: 3
        }).setOrigin(0.5);

        // Level selector cards
        this.levelCards = [];
        const cardPositions = [212, 512, 812];
        [1, 2, 3].forEach((levelId, idx) => {
            const card = this.createLevelCard(cardPositions[idx], 318, levelId);
            this.levelCards.push(card);
        });

        // Arsenal / unlocked upgrades strip
        this.add.text(512, 424, 'ARSENAL Y ARTEFACTOS DEL PROTOTIPO TR', {
            fontFamily: 'Arial, sans-serif',
            fontSize: 12,
            color: '#889aa6',
            letterSpacing: 3
        }).setOrigin(0.5);

        this.createUpgradeBadge(212, 464, 'METRALLETA [J]', '1 bala · Nivel 1', this.progress.hasMachineGun, 0x5ce1c3);
        this.createUpgradeBadge(512, 464, 'DOBLE DISPARO [J]', '2 balas · Nivel 2', this.progress.hasDoubleShot, 0xf2c14e);
        this.createUpgradeBadge(812, 464, 'BALAS CRIOGÉNICAS', 'Ralentiza · Jefe N3', this.progress.hasSlowBullets, 0x5ef2ff);

        // Main start button
        this.startButton = this.add.rectangle(512, 566, 320, 64, 0x5ce1c3)
            .setStrokeStyle(2, 0xffffff, 0.35)
            .setInteractive({ useHandCursor: true });
        this.startLabel = this.add.text(512, 566, '', {
            fontFamily: 'Arial Black, Arial, sans-serif',
            fontSize: 19,
            color: '#071410',
            letterSpacing: 2
        }).setOrigin(0.5);

        this.startButton.on('pointerover', () => this.startButton.setFillStyle(0x88f4dc));
        this.startButton.on('pointerout', () => this.refreshSelection());
        this.startButton.on('pointerup', () => this.startSelectedLevel());

        // Controls footer
        this.add.rectangle(512, 686, 860, 52, 0x101822, 0.88)
            .setStrokeStyle(1, 0xffffff, 0.12);
        this.add.text(512, 676, 'W A S D  o  FLECHAS: CONDUCIR   ·   J: DISPARAR METRALLETA / DOBLE CAÑÓN', {
            fontFamily: 'Arial, sans-serif',
            fontSize: 13,
            color: '#dce5ec',
            letterSpacing: 1
        }).setOrigin(0.5);
        this.add.text(512, 697, 'CONSEJO: EL CAMINO TIENE CURVAS · SALIR DE LA PISTA REDUCE TU VELOCIDAD AL 50%', {
            fontFamily: 'Arial, sans-serif',
            fontSize: 12,
            color: '#8ca0ad',
            letterSpacing: 1
        }).setOrigin(0.5);

        // Optional reset campaign button if player already has progress
        if (this.progress.highestLevel > 1 || this.progress.bossDefeated)
        {
            const resetBtn = this.add.text(988, 32, 'REINICIAR PROGRESO', {
                fontFamily: 'Arial, sans-serif',
                fontSize: 12,
                color: '#8fa0ad',
                letterSpacing: 1
            }).setOrigin(1, 0.5).setInteractive({ useHandCursor: true });

            resetBtn.on('pointerover', () => resetBtn.setColor('#ff6a4d'));
            resetBtn.on('pointerout', () => resetBtn.setColor('#8fa0ad'));
            resetBtn.on('pointerup', () => {
                resetProgress();
                this.scene.restart();
            });
        }

        this.refreshSelection();

        this.input.keyboard.once('keydown-SPACE', () => this.startSelectedLevel());
        this.input.keyboard.once('keydown-ENTER', () => this.startSelectedLevel());
    }

    drawCurvedBackdrop ()
    {
        const g = this.add.graphics();
        g.fillStyle(0x557054, 1);
        g.fillRect(0, 0, 1024, 768);

        const step = 16;
        const halfRoad = 235;
        for (let y = 0; y < 768; y += step)
        {
            const yNext = y + step;
            const c0 = 512 + Math.sin(y * 0.008) * 125;
            const c1 = 512 + Math.sin(yNext * 0.008) * 125;

            g.fillStyle(0x2c343d, 1);
            g.beginPath();
            g.moveTo(c0 - halfRoad, y);
            g.lineTo(c0 + halfRoad, y);
            g.lineTo(c1 + halfRoad, yNext);
            g.lineTo(c1 - halfRoad, yNext);
            g.closePath();
            g.fillPath();

            g.fillStyle(0x3c454e, 1);
            g.beginPath();
            g.moveTo(c0 - halfRoad + 12, y);
            g.lineTo(c0 + halfRoad - 12, y);
            g.lineTo(c1 + halfRoad - 12, yNext);
            g.lineTo(c1 - halfRoad + 12, yNext);
            g.closePath();
            g.fillPath();

            if (Math.floor(y / 48) % 2 === 0)
            {
                g.fillStyle(0xf1df9b, 0.6);
                g.fillRect(c0 - halfRoad / 3 - 3, y, 6, step);
                g.fillRect(c0 + halfRoad / 3 - 3, y, 6, step);
            }
        }
    }

    createLevelCard (x, y, levelId)
    {
        const cfg = LEVEL_CONFIGS[levelId];
        const unlocked = levelId <= this.progress.highestLevel;
        const isBoss = cfg.type === 'boss';

        const container = this.add.container(x, y);
        const bg = this.add.rectangle(0, 0, 272, 140, unlocked ? 0x121b24 : 0x0c1117, 0.96)
            .setStrokeStyle(2, unlocked ? 0x2e4354 : 0x1e2832);

        const tagColor = isBoss ? '#ff6a4d' : '#5ce1c3';
        const levelLabel = this.add.text(0, -44, cfg.name, {
            fontFamily: 'Arial Black, Arial, sans-serif',
            fontSize: 22,
            color: unlocked ? '#ffffff' : '#596875',
            letterSpacing: 2
        }).setOrigin(0.5);

        const titleLabel = this.add.text(0, -14, cfg.shortTitle.toUpperCase(), {
            fontFamily: 'Arial, sans-serif',
            fontSize: 13,
            color: unlocked ? tagColor : '#4f5d68',
            letterSpacing: 1.5
        }).setOrigin(0.5);

        let detailLine = '';
        if (!unlocked)
        {
            detailLine = `BLOQUEADO\nCompleta el Nivel ${levelId - 1}`;
        }
        else if (levelId === 1)
        {
            detailLine = '500 m · Curvas suaves\nPremio: Metralleta (J)';
        }
        else if (levelId === 2)
        {
            detailLine = '700 m · Curvas y Cajas\nPremio: Doble Disparo (J)';
        }
        else
        {
            detailLine = 'Jefe 20,000 HP · Sin tiempo\nPremio: Balas Ralentizadoras';
        }

        const detailLabel = this.add.text(0, 26, detailLine, {
            fontFamily: 'Arial, sans-serif',
            fontSize: 13,
            color: unlocked ? '#b8c8d4' : '#556470',
            align: 'center',
            lineSpacing: 5
        }).setOrigin(0.5);

        container.add([bg, levelLabel, titleLabel, detailLabel]);

        if (unlocked)
        {
            bg.setInteractive({ useHandCursor: true });
            bg.on('pointerup', () => {
                this.selectedLevel = levelId;
                setCurrentLevel(levelId);
                this.refreshSelection();
            });
        }

        return { levelId, unlocked, isBoss, bg };
    }

    createUpgradeBadge (x, y, title, sub, active, colorHex)
    {
        const bg = this.add.rectangle(x, y, 272, 48, active ? 0x13242b : 0x0d131a, 0.95)
            .setStrokeStyle(1.5, active ? colorHex : 0x24313d);
        const dot = this.add.circle(x - 114, y, 6, active ? colorHex : 0x384652);
        this.add.text(x - 98, y - 9, title, {
            fontFamily: 'Arial Black, Arial, sans-serif',
            fontSize: 12,
            color: active ? '#f3f8fb' : '#5d6e7c',
            letterSpacing: 1
        }).setOrigin(0, 0.5);
        this.add.text(x - 98, y + 9, active ? `ACTIVO · ${sub}` : `BLOQUEADO · ${sub}`, {
            fontFamily: 'Arial, sans-serif',
            fontSize: 11,
            color: active ? '#9adcd0' : '#4a5863'
        }).setOrigin(0, 0.5);
        return { bg, dot };
    }

    refreshSelection ()
    {
        const cfg = LEVEL_CONFIGS[this.selectedLevel];
        this.subtitleText.setText(`${cfg.name}  /  ${cfg.subtitle}`);
        this.startLabel.setText(cfg.type === 'boss' ? 'ENFRENTAR JEFE (NIVEL 3)' : `INICIAR ${cfg.name}`);
        this.startButton.setFillStyle(cfg.type === 'boss' ? 0xff5a3c : 0x5ce1c3);
        this.startLabel.setColor(cfg.type === 'boss' ? '#ffffff' : '#071410');

        for (const card of this.levelCards)
        {
            if (!card.unlocked)
            {
                continue;
            }
            const isSelected = card.levelId === this.selectedLevel;
            const accent = card.isBoss ? 0xff5a3c : 0x5ce1c3;
            card.bg.setFillStyle(isSelected ? 0x192836 : 0x121b24, 0.98);
            card.bg.setStrokeStyle(isSelected ? 3 : 1.5, isSelected ? accent : 0x2e4354);
        }
    }

    startSelectedLevel ()
    {
        setCurrentLevel(this.selectedLevel);
        this.scene.start('Game', { level: this.selectedLevel });
    }
}
