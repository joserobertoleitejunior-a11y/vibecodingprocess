/**
 * Samurai: jogo 3D visto de cima (Three.js), carregado só quando alguém escolhe jogar.
 * O código do jogo fica em ferramentas/samurai/ e é empacotado em samurai.bundle.js.
 */
export default {
  id: 'samurai', nome: 'Samurai', cor: '#ff3b3b', w: 192, h: 120,
  desc: 'Samurai visto de cima: corte os bugs com a katana e arremesse pedras de longe.',
  dica: 'WASD move · Espaço ou clique corta · X arremessa pedra · mouse mira', dicaToque: 'Direção move · A corta · B arremessa pedra',
  pad: ['esq', 'cima', 'baixo', 'dir', 'acao2', 'acao'],
  // cena noturna: mais luz nas letras, chão quase preto vira fundo, câmera um pouco mais perto
  luz: { ganho: 1.7, limiar: 0.085 }, zoom: 1.3,
  async carregar() {
    const modulo = await import('./samurai.bundle.js');
    return modulo.default;
  },
};
