/**
 * Samurai: jogo 3D visto de cima (Three.js), carregado só quando alguém escolhe jogar.
 * O código do jogo fica em ferramentas/samurai/ e é empacotado em samurai.bundle.js.
 */
export default {
  id: 'samurai', nome: 'Samurai', cor: '#ff3b3b', w: 192, h: 120,
  desc: 'Samurai visto de cima: corte os bugs com a katana e arremesse pedras de longe.',
  dica: 'WASD move · Espaço ou clique corta · X arremessa pedra · mouse mira', dicaToque: 'Direção move · A corta · B arremessa pedra',
  pad: ['esq', 'cima', 'baixo', 'dir', 'acao2', 'acao'],
  async carregar() {
    const modulo = await import('./samurai.bundle.js');
    return modulo.default;
  },
};
