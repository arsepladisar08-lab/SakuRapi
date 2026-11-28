/* Satu-satunya konfigurasi frontend publik. Kosong = Preview Mode. */
(function (global) {
  'use strict';
  global.GASLY_CONFIG = Object.freeze({
    EXEC_URL: 'https://script.google.com/macros/s/AKfycbyyP8jj5Lt0D64sMMvBdPGZyvgJ2mz2mFn89rVs5X6dtmbXCxULxszBc9t07xA4Uw7_Yw/exec',
    REQUEST_TIMEOUT_MS: 20000,
    ALLOW_SESSION_STORAGE: false,
    ENTITY_IS_PRIVATE: true,
    DATA_CLASSIFICATION: 'CONFIDENTIAL',
    SCHEMA_VERSION: '1.0.0',
    APP_NAME: 'SakuRapi'
  });
})(window);
