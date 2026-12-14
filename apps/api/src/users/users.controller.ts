import { Body, Controller, Get, Param, Patch, Query, Req, UseGuards } from '@nestjs/common';
import { UsersService } from './users.service.js';
import { ChangePasswordDto } from './dto/change-password.dto.js';
import { AccessGuard } from '../auth/guards/access.guard.js';
import type { Request } from 'express';
import { UpdateUserDto } from './dto/update.dto.js';
import { RolesGuard } from '../auth/guards/roles.guard.js';
import { Role, Roles } from '../auth/decorators/roles.decorator.js';
import { UsersQueryDto } from './dto/users-query.dto.js';
import { UpdateUserStatusDto } from './dto/update-user-status.dto.js';

type AuthenticatedRequest = Request & {
    user: { sub: string };
};

@Controller('users')
@UseGuards(AccessGuard)
export class UsersController {
    constructor(private readonly usersService: UsersService) {}

    @Patch('me/password')
    changePassword(
        @Req() req: AuthenticatedRequest,
        @Body() dto: ChangePasswordDto,
    ) {
        return this.usersService.changePassword(req.user.sub, dto);
    }

    @Get('me')
    getProfile(@Req() req: AuthenticatedRequest) {
        return this.usersService.getProfile(req.user.sub);
    }

    @Patch('me')
    updateProfile(
        @Req() req: AuthenticatedRequest,
        @Body() dto: UpdateUserDto,
    ) {
        return this.usersService.updateProfile(req.user.sub, dto);
    }

    @Get()
    @UseGuards(RolesGuard)
    @Roles(Role.ADMIN)
    findAll(@Query() query: UsersQueryDto) {
        return this.usersService.findAll(query);
    }

    @Get(':userId')
    @UseGuards(RolesGuard)
    @Roles(Role.ADMIN)
    findOneForAdmin(@Param('userId') userId: string) {
        return this.usersService.findOneForAdmin(userId);
    }

    @Patch(':userId/status')
    @UseGuards(RolesGuard)
    @Roles(Role.ADMIN)
    updateUserStatus(
        @Param('userId') userId: string,
        @Req() req: AuthenticatedRequest,
        @Body() dto: UpdateUserStatusDto,
    ) {
        return this.usersService.updateUserStatus(
            userId,
            dto.isActive,
            req.user.sub,
        );
    }
}
