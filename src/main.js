import StartGame from './game/main';

const launchGame = () => {
    StartGame('game-container');
};

if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', launchGame, { once: true });
} else {
    launchGame();
}
