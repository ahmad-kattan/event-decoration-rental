import { Body, Controller, Get, Post, Query } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Auth } from '../common/decorators/auth.decorator.js';
import { CurrentUser } from '../common/decorators/index.js';
import { Role } from '../generated/prisma/enums.js';
import { ListTransactionsQueryDto } from './dto/list-transactions-query.dto.js';
import { TopupDto } from './dto/topup.dto.js';
import { WalletService } from './wallet.service.js';

@ApiTags('Wallet')
@Controller('wallet')
export class WalletController {
  constructor(private readonly walletService: WalletService) {}

  @Get('me')
  @Auth(Role.CUSTOMER)
  @ApiOperation({ summary: 'My wallet balance' })
  getMyWallet(@CurrentUser('userId') userId: number) {
    return this.walletService.getMyWallet(userId);
  }

  @Post('topup')
  @Auth(Role.CUSTOMER)
  @ApiOperation({
    summary: 'Top up my wallet',
    description:
      'Adds funds to availableBalance (no payment gateway). amount: 1–10000, max 2 decimal places.',
  })
  topup(@CurrentUser('userId') userId: number, @Body() dto: TopupDto) {
    return this.walletService.topup(userId, dto);
  }

  @Get('transactions')
  @Auth(Role.CUSTOMER)
  @ApiOperation({
    summary: 'My wallet transactions',
    description: 'Paginated ledger, newest first. Optional filter by type.',
  })
  listTransactions(
    @CurrentUser('userId') userId: number,
    @Query() query: ListTransactionsQueryDto,
  ) {
    return this.walletService.listTransactions(userId, query);
  }
}
