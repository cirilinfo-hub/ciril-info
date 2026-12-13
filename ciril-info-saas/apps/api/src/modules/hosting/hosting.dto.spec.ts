import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateFtpAccountDto, CreateMailboxDto, PanelDatabaseDto, PanelPasswordDto } from './hosting.dto.js';

const errorsFor = async (cls: new () => object, body: object) => (await validate(plainToInstance(cls, body))).map((e) => e.property);

describe('passwords a customer chooses for their hosting', () => {
  it('may be left out, so one is generated', async () => {
    expect(await errorsFor(PanelPasswordDto, {})).toEqual([]);
    expect(await errorsFor(PanelDatabaseDto, { name: 'shop' })).toEqual([]);
    expect(await errorsFor(CreateMailboxDto, { login: 'hello', quotaMb: 1024 })).toEqual([]);
    expect(await errorsFor(CreateFtpAccountDto, { kind: 'ftp', name: 'designer', folder: '' })).toEqual([]);
  });

  it('must be strong enough for the mail, FTP and database servers', async () => {
    expect(await errorsFor(PanelPasswordDto, { password: 'My-own-Pass-1' })).toEqual([]);
    for (const password of ['Sh0rt-pw', 'no-capital-1x', 'NO-SMALL-LETTER-1', 'No-Number-here', 'NoSymbol12345', 'Has a space-1A', 'Accented-é-1Ab', `Aa1-${'x'.repeat(61)}`, '']) {
      expect(await errorsFor(PanelPasswordDto, { password }), password).toEqual(['password']);
    }
  });
});
