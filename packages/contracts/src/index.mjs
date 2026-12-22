export * from './brand.mjs';
export * from './errors.mjs';
export * from './permissions.mjs';
export * from './events.mjs';
export * from './order-lifecycle.mjs';

export const API_PREFIX = '/api/v1';

export const PAGINATION = Object.freeze({ defaultLimit: 25, maxLimit: 100 });

export const PASSWORD_POLICY = Object.freeze({ minLength: 12, maxLength: 128 });
export * from './call-lifecycle.mjs';
export * from './voice.mjs';
export * from './operations.mjs';
export * from './saas.mjs';
export * from './scale.mjs';
export * from './languages.mjs';
export * from './marketplace.mjs';
export * from './sdks.mjs';
