export const assertReceiverEnvironment = (nodeEnv = process.env.NODE_ENV): void => {
  if (nodeEnv === 'production') throw new Error('The test receiver is for development only');
};
