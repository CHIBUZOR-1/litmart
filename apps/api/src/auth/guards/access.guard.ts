// src/auth/guards/access.guard.ts
import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import type { Request } from 'express';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator.js';
import { PrismaService } from '../../prisma/prisma.service.js';

type AccessTokenPayload = {
  sub: string;
  role: string;
};

type AuthenticatedRequest = Request & {
  cookies?: Record<string, string>;
  user?: AccessTokenPayload;
};

@Injectable()
export class AccessGuard implements CanActivate {
  constructor( private readonly jwt: JwtService, private readonly config: ConfigService, private readonly reflector: Reflector, private readonly prisma: PrismaService, ) {}
  async canActivate(context: ExecutionContext,): Promise<boolean> {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const isPublic = this.reflector.getAllAndOverride<boolean>(
        IS_PUBLIC_KEY,
        [context.getHandler(), context.getClass()],
    );

    if (isPublic) {
        return true;
    }

    const accessToken = request.cookies?.accessToken;

    if (!accessToken) {
      throw new UnauthorizedException('Authentication required');
    }

    const secret = this.config.getOrThrow<string>('JWT_ACCESS_SECRET');

    try {
      const payload = await this.jwt.verifyAsync<AccessTokenPayload>(accessToken, {
          secret,
        });

      if (typeof payload.sub !== 'string' || !payload.sub || typeof payload.role !== 'string' || !payload.role ) {
        throw new UnauthorizedException('Invalid access token');
      }
      const user = await this.prisma.user.findUnique({
          where: { id: payload.sub },
          select: {
              id: true,
              role: true,
              isActive: true,
          },
      });

      if (!user || !user.isActive) {
          throw new UnauthorizedException('Account is inactive or no longer exists');
      }
      request.user = {
          sub: user.id,
          role: user.role,
      };

      return true;
    } catch (error) {
      if (error instanceof UnauthorizedException) {
        throw error;
      }

      throw new UnauthorizedException(
        'Invalid or expired access token',
      );
    }
  }
}
