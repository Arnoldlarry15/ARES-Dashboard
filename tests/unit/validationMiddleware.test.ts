import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { VercelRequest, VercelResponse } from '@vercel/node';
import {
  validateRequest,
  sanitizeInput,
  sanitizeObject,
  type ValidationRule,
} from '../../lib/middleware/validation';

function createMockRes() {
  const statusSpy = vi.fn().mockReturnThis();
  const jsonSpy = vi.fn().mockReturnThis();
  const res = {
    status: statusSpy as unknown as VercelResponse['status'],
    json: jsonSpy as unknown as VercelResponse['json'],
  } as Partial<VercelResponse>;
  return { res, statusSpy, jsonSpy };
}

describe('Validation Middleware', () => {
  let mockReq: Partial<VercelRequest>;
  let mockRes: Partial<VercelResponse>;
  let statusSpy: ReturnType<typeof vi.fn>;
  let jsonSpy: ReturnType<typeof vi.fn>;
  let nextFn: ReturnType<typeof vi.fn<() => void>>;

  beforeEach(() => {
    ({ res: mockRes, statusSpy, jsonSpy } = createMockRes());
    mockReq = { body: {} };
    nextFn = vi.fn<() => void>();
  });

  describe('validateRequest()', () => {
    it('calls next() when request body satisfies all rules', () => {
      const rules: ValidationRule[] = [
        { field: 'name', type: 'string', required: true, minLength: 2, maxLength: 20, pattern: /^[a-zA-Z ]+$/ },
        { field: 'count', type: 'number', required: true },
        { field: 'active', type: 'boolean', required: true },
        { field: 'tags', type: 'array', required: true },
        { field: 'meta', type: 'object', required: true },
      ];
      mockReq.body = {
        name: 'Operation Ares',
        count: 5,
        active: true,
        tags: ['alpha', 'bravo'],
        meta: { priority: 1 },
      };

      validateRequest(rules)(mockReq as VercelRequest, mockRes as VercelResponse, nextFn);

      expect(nextFn).toHaveBeenCalledOnce();
      expect(statusSpy).not.toHaveBeenCalled();
      expect(jsonSpy).not.toHaveBeenCalled();
    });

    it('handles missing req.body (undefined or null) by defaulting to empty object', () => {
      const optionalMiddleware = validateRequest([{ field: 'note', type: 'string' }]);
      mockReq.body = undefined;
      optionalMiddleware(mockReq as VercelRequest, mockRes as VercelResponse, nextFn);
      expect(nextFn).toHaveBeenCalledOnce();

      const requiredMiddleware = validateRequest([{ field: 'name', required: true }]);
      const next2 = vi.fn<() => void>();
      const res2 = createMockRes();
      mockReq.body = null;
      requiredMiddleware(mockReq as VercelRequest, res2.res as VercelResponse, next2);
      expect(next2).not.toHaveBeenCalled();
      expect(res2.statusSpy).toHaveBeenCalledWith(400);
      expect(res2.jsonSpy).toHaveBeenCalledWith({
        error: 'Validation Error',
        message: 'Request validation failed',
        errors: [{ field: 'name', message: 'name is required' }],
      });
    });

    it('enforces required fields for undefined, null, and empty string, while allowing 0 and false', () => {
      const rules: ValidationRule[] = [
        { field: 'a', required: true },
        { field: 'b', required: true },
        { field: 'c', required: true },
        { field: 'zero', type: 'number', required: true },
        { field: 'flag', type: 'boolean', required: true },
      ];
      mockReq.body = {
        a: undefined,
        b: null,
        c: '',
        zero: 0,
        flag: false,
      };

      validateRequest(rules)(mockReq as VercelRequest, mockRes as VercelResponse, nextFn);

      expect(nextFn).not.toHaveBeenCalled();
      expect(statusSpy).toHaveBeenCalledWith(400);
      expect(jsonSpy).toHaveBeenCalledWith({
        error: 'Validation Error',
        message: 'Request validation failed',
        errors: [
          { field: 'a', message: 'a is required' },
          { field: 'b', message: 'b is required' },
          { field: 'c', message: 'c is required' },
        ],
      });
    });

    it('skips validation for optional fields when undefined or null', () => {
      const rules: ValidationRule[] = [
        { field: 'opt1', type: 'string', minLength: 5 },
        { field: 'opt2', type: 'number', custom: () => false },
      ];
      mockReq.body = { opt1: undefined, opt2: null };

      validateRequest(rules)(mockReq as VercelRequest, mockRes as VercelResponse, nextFn);

      expect(nextFn).toHaveBeenCalledOnce();
      expect(statusSpy).not.toHaveBeenCalled();
    });

    it('validates all supported types: string, number, boolean, array, object', () => {
      const rules: ValidationRule[] = [
        { field: 'strField', type: 'string' },
        { field: 'numField', type: 'number' },
        { field: 'boolField', type: 'boolean' },
        { field: 'arrField', type: 'array' },
        { field: 'objField', type: 'object' },
      ];
      mockReq.body = {
        strField: 123,
        numField: '123',
        boolField: 'true',
        arrField: { not: 'an array' },
        objField: ['not', 'an', 'object'],
      };

      validateRequest(rules)(mockReq as VercelRequest, mockRes as VercelResponse, nextFn);

      expect(nextFn).not.toHaveBeenCalled();
      expect(statusSpy).toHaveBeenCalledWith(400);
      expect(jsonSpy).toHaveBeenCalledWith({
        error: 'Validation Error',
        message: 'Request validation failed',
        errors: [
          { field: 'strField', message: 'strField must be of type string' },
          { field: 'numField', message: 'numField must be of type number' },
          { field: 'boolField', message: 'boolField must be of type boolean' },
          { field: 'arrField', message: 'arrField must be of type array' },
          { field: 'objField', message: 'objField must be of type object' },
        ],
      });
    });

    it('validates minLength, maxLength, and pattern on string fields', () => {
      const rules: ValidationRule[] = [
        { field: 'short', type: 'string', minLength: 5 },
        { field: 'long', type: 'string', maxLength: 4 },
        { field: 'code', type: 'string', pattern: /^[A-Z]{3}-\d{2}$/ },
      ];
      mockReq.body = {
        short: 'abc',
        long: 'too-long',
        code: 'invalid',
      };

      validateRequest(rules)(mockReq as VercelRequest, mockRes as VercelResponse, nextFn);

      expect(nextFn).not.toHaveBeenCalled();
      expect(statusSpy).toHaveBeenCalledWith(400);
      expect(jsonSpy).toHaveBeenCalledWith({
        error: 'Validation Error',
        message: 'Request validation failed',
        errors: [
          { field: 'short', message: 'short must be at least 5 characters long' },
          { field: 'long', message: 'long must be at most 4 characters long' },
          { field: 'code', message: 'code has invalid format' },
        ],
      });
    });

    it('supports custom validators returning true, false, or a string error message', () => {
      const rules: ValidationRule[] = [
        { field: 'valid', custom: (v) => v === 'ok' },
        { field: 'boolFail', custom: () => false },
        { field: 'msgFail', custom: () => 'must be a positive even number' },
      ];
      mockReq.body = {
        valid: 'ok',
        boolFail: 'bad',
        msgFail: 3,
      };

      validateRequest(rules)(mockReq as VercelRequest, mockRes as VercelResponse, nextFn);

      expect(nextFn).not.toHaveBeenCalled();
      expect(statusSpy).toHaveBeenCalledWith(400);
      expect(jsonSpy).toHaveBeenCalledWith({
        error: 'Validation Error',
        message: 'Request validation failed',
        errors: [
          { field: 'boolFail', message: 'boolFail is invalid' },
          { field: 'msgFail', message: 'must be a positive even number' },
        ],
      });
    });
  });

  describe('sanitizeInput()', () => {
    it('escapes HTML special characters (<, >, ", \', /)', () => {
      expect(sanitizeInput('<script>alert("xss")</script>')).toBe(
        '&lt;script&gt;alert(&quot;xss&quot;)&lt;&#x2F;script&gt;'
      );
      expect(sanitizeInput("O'Reilly / Test")).toBe('O&#x27;Reilly &#x2F; Test');
    });

    it('returns non-string values unchanged', () => {
      expect(sanitizeInput(42)).toBe(42);
      expect(sanitizeInput(true)).toBe(true);
      expect(sanitizeInput(null)).toBeNull();
      expect(sanitizeInput(undefined)).toBeUndefined();
      const obj = { a: '<b>' };
      expect(sanitizeInput(obj)).toBe(obj);
    });
  });

  describe('sanitizeObject()', () => {
    it('recursively sanitizes nested objects and arrays while preserving primitives', () => {
      const input = {
        title: '<b>Campaign</b>',
        count: 10,
        active: false,
        empty: null,
        tags: ['<img src="x">', 123, { nested: "a'b/c" }],
      };

      expect(sanitizeObject(input)).toEqual({
        title: '&lt;b&gt;Campaign&lt;&#x2F;b&gt;',
        count: 10,
        active: false,
        empty: null,
        tags: ['&lt;img src=&quot;x&quot;&gt;', 123, { nested: 'a&#x27;b&#x2F;c' }],
      });
    });

    it('ignores inherited prototype properties on objects', () => {
      const proto = { inherited: '<script>' };
      const obj = Object.create(proto) as Record<string, unknown>;
      obj.own = '<i>ok</i>';

      const result = sanitizeObject(obj) as Record<string, unknown>;
      expect(result).toEqual({ own: '&lt;i&gt;ok&lt;&#x2F;i&gt;' });
      expect(Object.prototype.hasOwnProperty.call(result, 'inherited')).toBe(false);
    });
  });
});
