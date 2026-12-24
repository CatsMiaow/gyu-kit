declare module 'claude-code' {
  interface PluginState {
    'gyu-kit': {
      /** What `/gyu-ysk` chose for this session, over every setting. */
      ysk: 'on' | 'off';
    };
  }
}
