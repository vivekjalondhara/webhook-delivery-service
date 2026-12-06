import { assertReceiverEnvironment } from '@/receiver/environment';

describe('test receiver environment', () => {
  it('refuses to run in production', () => {
    expect(() => assertReceiverEnvironment('production')).toThrow(/development/);
  });

  it('runs outside production', () => {
    expect(() => assertReceiverEnvironment('development')).not.toThrow();
  });
});
