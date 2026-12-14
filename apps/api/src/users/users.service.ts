// src/users/user.service.ts
import { BadRequestException, Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { UpdateUserDto } from './dto/update.dto.js';
import { ChangePasswordDto } from './dto/change-password.dto.js';
import * as bcrypt from 'bcryptjs';
import { UsersQueryDto } from './dto/users-query.dto.js';

@Injectable()
export class UsersService {
    constructor(private readonly prisma: PrismaService) {}

    private sanitizeUser<T extends Record<string, any>>(user: T) {
        const {
            passwordHash,
            hashedRefreshToken,
            verificationToken,
            verificationTokenExpiresAt,
            resetPasswordToken,
            resetPasswordTokenExpiresAt,
            ...safeUser
        } = user;

        return safeUser;
    }

  /**
   * Used by AuthService during registration and login
   */
  async findByEmail(email: string) {
    return this.prisma.user.findUnique({
      where: { email },
    });
  }

  async findById(userId: string) {
    return this.prisma.user.findUnique({
      where: { id: userId },
    });
  }

  /**
   * Used by AuthService during registration
   */
  async create(data: { 
    email: string; 
    firstName: string; 
    lastName: string; 
    passwordHash: string; 
  }) {
    return this.prisma.user.create({
      data: {
        email: data.email,
        firstName: data.firstName,
        lastName: data.lastName,
        passwordHash: data.passwordHash,
        role: 'CUSTOMER', // Default fallback matching your Prisma schema
      },
    });
  }

  /**
   * Used by UsersController to fetch personal customer profile details
   */
  async getProfile(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: {
        addresses: true,       // Includes related addresses from your model
        cart: true,            // Includes active shopping cart
        wishlist: true,        // Includes user wishlist items
      },
    });

    if (!user) {
      throw new NotFoundException('User profile not found');
    }

    // Safely remove the hashed password string before sending it downstream
    return this.sanitizeUser(user);
  }

  /**
   * Used by UsersController to update personal information via Partial DTO mappings
   */
  async updateProfile(userId: string, dto: UpdateUserDto) {
    // Check if user exists first to ensure explicit errors
    const userExists = await this.prisma.user.findUnique({ 
        where: { id: userId },
        select: { id: true },
    });
    if (!userExists) {
      throw new NotFoundException('User profile not found');
    }

    // Clean up input fields if they are supplied
    const dataToUpdate = {
        ...(dto.firstName !== undefined && {
            firstName: dto.firstName.trim(),
        }),
        ...(dto.lastName !== undefined && {
            lastName: dto.lastName.trim(),
        }),
        ...(dto.phone !== undefined && {
            phone: dto.phone.trim() || null,
        }),
    };

    if (Object.keys(dataToUpdate).length === 0) {
        throw new BadRequestException('No profile fields provided for update');
    }
    if (dto.firstName) dataToUpdate.firstName = dto.firstName.trim();
    if (dto.lastName) dataToUpdate.lastName = dto.lastName.trim();

    const updatedUser = await this.prisma.user.update({
      where: { id: userId },
      data: dataToUpdate,
    });

    return this.sanitizeUser(updatedUser);
  }

  async updateRefreshToken(userId: string, hashedRefreshToken: string | null) {
    return this.prisma.user.update({
      where: { id: userId },
      data: { hashedRefreshToken }, // 👈 This should show no red squiggly lines now!
    });
  }

  async revokeRefreshToken(userId: string) {
        return this.prisma.$transaction(
            async (tx) => {
                const users = await tx.$queryRaw<{ id: string }[]>`
                    SELECT id
                    FROM "User"
                    WHERE id = ${userId}
                    FOR UPDATE
                `;

                if (!users[0]) {
                    throw new NotFoundException('User not found');
                }

                await tx.user.update({
                    where: { id: userId },
                    data: { hashedRefreshToken: null },
                });
            },
            {
                maxWait: 10000,
                timeout: 20000,
            },
        );
    }

  async saveVerificationToken(
    userId: string,
    tokenHash: string,
    expiresAt: Date,
  ) {
    return this.prisma.user.update({
      where: { id: userId },
      data: {
        verificationToken: tokenHash,
        verificationTokenExpiresAt: expiresAt,
      },
    });
  }

  async verifyEmail(userId: string) {
    return this.prisma.user.update({
      where: { id: userId },
      data: {
        isEmailVerified: true,
        verificationToken: null,
        verificationTokenExpiresAt: null,
      },
    });
  }

  async savePasswordResetToken(
    userId: string,
    tokenHash: string,
    expiresAt: Date,
  ) {
    return this.prisma.user.update({
      where: { id: userId },
      data: {
        resetPasswordToken: tokenHash,
        resetPasswordTokenExpiresAt: expiresAt,
      },
    });
  }

  async resetPassword( tokenHash: string, passwordHash: string, ) {
      return this.prisma.$transaction(
          async (tx) => {
              const users = await tx.$queryRaw<
                  {
                      id: string;
                      resetPasswordToken: string | null;
                      resetPasswordTokenExpiresAt: Date | null;
                  }[]
              >`
                  SELECT
                      id,
                      "resetPasswordToken",
                      "resetPasswordTokenExpiresAt"
                  FROM "User"
                  WHERE "resetPasswordToken" = ${tokenHash}
                  FOR UPDATE
              `;

              const user = users[0];

              if (
                  !user ||
                  !user.resetPasswordTokenExpiresAt ||
                  user.resetPasswordTokenExpiresAt <= new Date()
              ) {
                  throw new BadRequestException(
                      'Invalid or expired password-reset token',
                  );
              }

              await tx.user.update({
                  where: { id: user.id },
                  data: {
                      passwordHash,
                      resetPasswordToken: null,
                      resetPasswordTokenExpiresAt: null,
                      hashedRefreshToken: null,
                  },
              });

              return {
                  message: 'Password reset successfully. Please log in again.',
                  status: 'ok',
              };
          },
          {
              maxWait: 10000,
              timeout: 20000,
          },
      );
  }

  async findByVerificationToken(tokenHash: string) {
    return this.prisma.user.findFirst({
      where: {
        verificationToken: tokenHash,
      },
    });
  }

  async findByPasswordResetToken(tokenHash: string) {
    return this.prisma.user.findFirst({
      where: {
        resetPasswordToken: tokenHash,
      },
    });
  }

  async changePassword(userId: string, dto: ChangePasswordDto) {
      if (dto.currentPassword === dto.newPassword) {
          throw new BadRequestException(
              'New password must be different from current password',
          );
      }

      // Hash outside the transaction.
      const newPasswordHash = await bcrypt.hash(dto.newPassword, 12);

      return this.prisma.$transaction(
          async (tx) => {
              // Lock the user row and retrieve the password hash.
              const users = await tx.$queryRaw<
                  { id: string; passwordHash: string | null; isActive: boolean }[]
              >`
                  SELECT id, "passwordHash", "isActive"
                  FROM "User"
                  WHERE id = ${userId}
                  FOR UPDATE
              `;

              const user = users[0];

              if (!user) {
                  throw new NotFoundException('User not found');
              }

              if (!user.passwordHash) {
                  throw new BadRequestException(
                      'Password change is not available for this account',
                  );
              }
              if (!user.isActive) {
                  throw new UnauthorizedException('Account is inactive');
              }

              const isPasswordValid = await bcrypt.compare(
                  dto.currentPassword,
                  user.passwordHash,
              );

              if (!isPasswordValid) {
                  throw new UnauthorizedException(
                      'Current password is incorrect',
                  );
              }

              await tx.user.update({
                  where: { id: userId },
                  data: {
                      passwordHash: newPasswordHash,
                      hashedRefreshToken: null,
                  },
              });

              return {
                  message: 'Password changed successfully. Please log in again.',
              };
          },
          {
              maxWait: 10000,
              timeout: 20000,
          },
      );
  }

  async findAll(query: UsersQueryDto) {
      const { page, limit } = query;
      const skip = (page - 1) * limit;

      const [users, total] = await this.prisma.$transaction([
          this.prisma.user.findMany({
              skip,
              take: limit,
              orderBy: { createdAt: 'desc' },
              select: {
                  id: true,
                  email: true,
                  firstName: true,
                  lastName: true,
                  phone: true,
                  role: true,
                  isActive: true,
                  isEmailVerified: true,
                  createdAt: true,
                  updatedAt: true,
              },
          }),
          this.prisma.user.count(),
      ]);

      return {
          data: users,
          meta: {
              total,
              page,
              limit,
              totalPages: Math.ceil(total / limit),
              hasNextPage: page * limit < total,
              hasPreviousPage: page > 1,
          },
      };
  }

  async findOneForAdmin(userId: string) {
      const user = await this.prisma.user.findUnique({
          where: { id: userId },
          select: {
              id: true,
              email: true,
              firstName: true,
              lastName: true,
              phone: true,
              role: true,
              isActive: true,
              isEmailVerified: true,
              createdAt: true,
              updatedAt: true,
          },
      });

      if (!user) {
          throw new NotFoundException('User not found');
      }

      return user;
  }

  async updateUserStatus( userId: string, isActive: boolean, adminId: string, ) {
        if (userId === adminId && !isActive) {
            throw new BadRequestException(
                'You cannot deactivate your own account',
            );
        }

        return this.prisma.$transaction(
            async (tx) => {
                const users = await tx.$queryRaw<{ id: string }[]>`
                    SELECT id
                    FROM "User"
                    WHERE id = ${userId}
                    FOR UPDATE
                `;

                if (!users[0]) {
                    throw new NotFoundException('User not found');
                }

                const updatedUser = await tx.user.update({
                    where: { id: userId },
                    data: {
                        isActive,
                        ...(isActive ? {} : { hashedRefreshToken: null }),
                    },
                    select: {
                        id: true,
                        email: true,
                        firstName: true,
                        lastName: true,
                        role: true,
                        isActive: true,
                        updatedAt: true,
                    },
                });

                return {
                    message: `User account ${isActive ? 'activated' : 'deactivated'} successfully`,
                    user: updatedUser,
                };
            },
            {
                maxWait: 10000,
                timeout: 20000,
            },
        );
    }

}
