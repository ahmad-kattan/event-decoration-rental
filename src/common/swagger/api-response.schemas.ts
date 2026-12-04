import { applyDecorators } from '@nestjs/common';
import { ApiResponse, type SchemaObject } from '@nestjs/swagger';

export const stringSchema: SchemaObject = { type: 'string' };
export const numberSchema: SchemaObject = { type: 'number' };
export const integerSchema: SchemaObject = { type: 'integer' };
export const booleanSchema: SchemaObject = { type: 'boolean' };

export function arraySchema(items: SchemaObject): SchemaObject {
  return { type: 'array', items };
}

export function objectSchema(
  properties: Record<string, SchemaObject>,
  required = Object.keys(properties),
): SchemaObject {
  return { type: 'object', properties, required };
}

const paginationMetaSchema = objectSchema({
  total: integerSchema,
  page: integerSchema,
  limit: integerSchema,
  totalPages: integerSchema,
  hasNextPage: booleanSchema,
  hasPreviousPage: booleanSchema,
});

export const errorResponseSchema = objectSchema(
  {
    success: { type: 'boolean', enum: [false] },
    statusCode: integerSchema,
    message: stringSchema,
    errors: arraySchema(stringSchema),
    timestamp: { type: 'string', format: 'date-time' },
    path: stringSchema,
  },
  ['success', 'statusCode', 'message', 'timestamp', 'path'],
);

export function ApiSuccessResponse(
  data: SchemaObject,
  status = 200,
  description?: string,
) {
  return applyDecorators(
    ApiResponse({
      status,
      description,
      schema: objectSchema({
        success: { type: 'boolean', enum: [true] },
        data,
      }),
    }),
  );
}

export function ApiPaginatedResponse(
  item: SchemaObject,
  description?: string,
) {
  return applyDecorators(
    ApiResponse({
      status: 200,
      description,
      schema: objectSchema({
        success: { type: 'boolean', enum: [true] },
        data: arraySchema(item),
        meta: paginationMetaSchema,
      }),
    }),
  );
}

export function ApiErrorResponse(status: number, description: string) {
  return applyDecorators(
    ApiResponse({ status, description, schema: errorResponseSchema }),
  );
}
