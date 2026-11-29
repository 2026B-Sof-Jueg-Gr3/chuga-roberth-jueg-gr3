const PROGRESS_KEY = 'terrarush.progress.v2';
const LEGACY_BEST_TIME_KEY = 'terrarush.bestTime.level1';

export const LEVEL_CONFIGS = {
    1: {
        id: 1,
        name: 'NIVEL 1',
        shortTitle: 'Autopista Curva',
        subtitle: 'AUTOPISTA CON CURVAS  ·  500 M',
        type: 'race',
        distance: 500,
        roadWidth: 480,
        baseSpeed: 340,
        maxSpeed: 500,
        speedRamp: 2.2,
        curveAmplitude: 118,
        curveFrequency: 0.0038,
        secondaryAmplitude: 38,
        secondaryFrequency: 0.0085,
        spawnBaseInterval: 1.22,
        spawnMinInterval: 0.72,
        crateChance: 0.35,
        fastEnemyChance: 0.12,
        carHp: 100,
        crateHp: 50,
        theme: {
            grass: 0x7ca371,
            grassStripe: 0x739868,
            shoulder: 0x627d58,
            asphaltOuter: 0x2c343d,
            asphaltInner: 0x3d464f,
            edgeLine: 0xf1df9b,
            laneLine: 0xf3f0d7,
            curbA: 0xe6e2c8,
            curbB: 0xd85e50,
            treeGreens: [0x345b3e, 0x3c6745, 0x47754c, 0x527b4c],
            treeHighlight: 0x71915a
        },
        rewardTitle: 'METRALLETA DESBLOQUEADA',
        rewardDesc: 'Recompensa Nivel 1: Pulsa J para disparar balas (cadencia normal) y destruir cajas y autos.'
    },
    2: {
        id: 2,
        name: 'NIVEL 2',
        shortTitle: 'Zona Interceptor',
        subtitle: 'CURVAS EXTREMAS E INTERCEPTORES  ·  700 M',
        type: 'race',
        distance: 700,
        roadWidth: 440,
        baseSpeed: 400,
        maxSpeed: 585,
        speedRamp: 2.9,
        curveAmplitude: 162,
        curveFrequency: 0.0052,
        secondaryAmplitude: 56,
        secondaryFrequency: 0.0115,
        spawnBaseInterval: 0.92,
        spawnMinInterval: 0.48,
        crateChance: 0.40,
        fastEnemyChance: 0.42,
        carHp: 100,
        crateHp: 50,
        theme: {
            grass: 0x495b59,
            grassStripe: 0x415250,
            shoulder: 0x364443,
            asphaltOuter: 0x202731,
            asphaltInner: 0x2d3642,
            edgeLine: 0xffa64d,
            laneLine: 0xdbe9f4,
            curbA: 0xf2c14e,
            curbB: 0xd93b3b,
            treeGreens: [0x2c4a47, 0x365752, 0x41645c, 0x28403e],
            treeHighlight: 0x5d8b80
        },
        rewardTitle: 'DOBLE DISPARO DESBLOQUEADO',
        rewardDesc: 'Recompensa Nivel 2: Al pulsar J ahora lanzas 2 balas simultáneas con la misma cadencia.'
    },
    3: {
        id: 3,
        name: 'NIVEL 3',
        shortTitle: 'Jefe Aegis-Omega',
        subtitle: 'COMBATE CONTRA MÁQUINA FUTURISTA  ·  SIN TIEMPO',
        type: 'boss',
        bossName: 'AEGIS-OMEGA MK-IX',
        bossMaxHp: 20000,
        carHp: 100,
        crateHp: 50,
        rewardTitle: 'ARTEFACTO: BALAS RALENTIZADORAS',
        rewardDesc: 'Artefacto del Jefe: Tus disparos ahora liberan un pulso criogénico que ralentiza a los enemigos.'
    }
};

function createDefaultProgress ()
{
    let legacyTime = null;
    try
    {
        const rawLegacy = window.localStorage.getItem(LEGACY_BEST_TIME_KEY);
        const parsed = Number(rawLegacy);
        if (rawLegacy !== null && Number.isFinite(parsed) && parsed > 0)
        {
            legacyTime = parsed;
        }
    }
    catch
    {
        legacyTime = null;
    }

    return {
        currentLevel: 1,
        highestLevel: 1,
        hasMachineGun: false,
        hasDoubleShot: false,
        hasSlowBullets: false,
        bossDefeated: false,
        bestTimes: {
            1: legacyTime,
            2: null
        }
    };
}

export function loadProgress ()
{
    const fallback = createDefaultProgress();
    try
    {
        const raw = window.localStorage.getItem(PROGRESS_KEY);
        if (!raw)
        {
            return fallback;
        }
        const parsed = JSON.parse(raw);
        const highestLevel = Math.max(1, Math.min(3, Number(parsed.highestLevel) || 1));
        const currentLevel = Math.max(1, Math.min(highestLevel, Number(parsed.currentLevel) || 1));
        return {
            currentLevel,
            highestLevel,
            hasMachineGun: Boolean(parsed.hasMachineGun) || highestLevel >= 2,
            hasDoubleShot: Boolean(parsed.hasDoubleShot) || highestLevel >= 3,
            hasSlowBullets: Boolean(parsed.hasSlowBullets) || Boolean(parsed.bossDefeated),
            bossDefeated: Boolean(parsed.bossDefeated),
            bestTimes: {
                1: isValidTime(parsed?.bestTimes?.[1]) ? Number(parsed.bestTimes[1]) : fallback.bestTimes[1],
                2: isValidTime(parsed?.bestTimes?.[2]) ? Number(parsed.bestTimes[2]) : null
            }
        };
    }
    catch
    {
        return fallback;
    }
}

function isValidTime (value)
{
    const numeric = Number(value);
    return value !== null && value !== undefined && Number.isFinite(numeric) && numeric > 0;
}

export function saveProgress (progress)
{
    try
    {
        window.localStorage.setItem(PROGRESS_KEY, JSON.stringify(progress));
        if (isValidTime(progress?.bestTimes?.[1]))
        {
            window.localStorage.setItem(LEGACY_BEST_TIME_KEY, String(progress.bestTimes[1]));
        }
    }
    catch (error)
    {
        console.warn('TerraRush: no se pudo guardar el progreso.', error);
    }
}

export function setCurrentLevel (level)
{
    const progress = loadProgress();
    const clamped = Math.max(1, Math.min(progress.highestLevel, Number(level) || 1));
    progress.currentLevel = clamped;
    saveProgress(progress);
    return progress;
}

export function completeLevel (level, elapsedSeconds = null)
{
    const progress = loadProgress();
    let isNewReward = false;

    if (level === 1)
    {
        isNewReward = !progress.hasMachineGun;
        progress.hasMachineGun = true;
        progress.highestLevel = Math.max(progress.highestLevel, 2);
        progress.currentLevel = 2;
        if (isValidTime(elapsedSeconds) && (!progress.bestTimes[1] || elapsedSeconds < progress.bestTimes[1]))
        {
            progress.bestTimes[1] = elapsedSeconds;
        }
    }
    else if (level === 2)
    {
        isNewReward = !progress.hasDoubleShot;
        progress.hasMachineGun = true;
        progress.hasDoubleShot = true;
        progress.highestLevel = Math.max(progress.highestLevel, 3);
        progress.currentLevel = 3;
        if (isValidTime(elapsedSeconds) && (!progress.bestTimes[2] || elapsedSeconds < progress.bestTimes[2]))
        {
            progress.bestTimes[2] = elapsedSeconds;
        }
    }
    else if (level === 3)
    {
        isNewReward = !progress.hasSlowBullets;
        progress.hasMachineGun = true;
        progress.hasDoubleShot = true;
        progress.hasSlowBullets = true;
        progress.bossDefeated = true;
        progress.highestLevel = 3;
        progress.currentLevel = 3;
    }

    saveProgress(progress);
    const cfg = LEVEL_CONFIGS[level];
    return {
        progress,
        isNewReward,
        rewardTitle: cfg.rewardTitle,
        rewardDesc: cfg.rewardDesc
    };
}

export function resetProgress ()
{
    const fresh = createDefaultProgress();
    fresh.bestTimes[1] = null;
    try
    {
        window.localStorage.removeItem(PROGRESS_KEY);
        window.localStorage.removeItem(LEGACY_BEST_TIME_KEY);
    }
    catch
    {
        // ignore storage errors
    }
    saveProgress(fresh);
    return fresh;
}
