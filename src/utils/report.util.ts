import { Dream, Report, User } from "entities";
import {
  FindOptionsRelations,
  FindOptionsSelect,
  FindOptionsWhere,
} from "typeorm";
import appDataSource from "database/app-data-source";
import env from "shared/env";
import { sendEmail } from "./ses.util";
import { escapeHtml, getEmailPrefix } from "./email.util";
import { ReportType } from "entities/ReportType.entity";
import { NATIVE_REPORT_TYPE_ID } from "constants/report.constantes";

const reportRepository = appDataSource.getRepository(Report);

export const getReportSelectedColumns = (): FindOptionsSelect<Report> => {
  return {
    id: true,
    uuid: true,
    dream: {
      uuid: true,
      name: true,
    },
    reportedBy: {
      uuid: true,
      name: true,
      email: true,
    },
    comments: true,
    processed: true,
    link: true,
    processedBy: {
      uuid: true,
      name: true,
      email: true,
    },
    reportedAt: true,
    processedAt: true,
    created_at: true,
    updated_at: true,
  };
};

export const getReportFindOptionsRelations =
  (): FindOptionsRelations<Report> => {
    return {
      dream: true,
      reportedBy: true,
      processedBy: true,
      type: true,
    };
  };

export const findOneReport = async ({
  where,
  select,
}: {
  where: FindOptionsWhere<Report> | FindOptionsWhere<Report>[];
  select: FindOptionsSelect<Report>;
}): Promise<Report | null> => {
  const playlist = await reportRepository.findOne({
    where: where,
    select: select,
    relations: getReportFindOptionsRelations(),
  });

  return playlist;
};

export const findOpenReport = (
  user: Pick<User, "id">,
  dream: Pick<Dream, "id">,
): Promise<Report | null> =>
  reportRepository.findOne({
    where: {
      reportedBy: { id: user.id },
      dream: { id: dream.id },
      processed: false,
    },
    select: getReportSelectedColumns(),
    relations: getReportFindOptionsRelations(),
  });

export const generateReportFromNative = async (user: User, dream: Dream) => {
  if (await findOpenReport(user, dream)) return;

  const report = new Report();
  report.reportedBy = user!;
  report.type = {
    id: NATIVE_REPORT_TYPE_ID,
  } as ReportType;
  report.dream = dream;
  report.comments = "Report generated from native client.";
  report.reportedAt = new Date();
  const createdReport = await reportRepository.save(report);

  await sendReportEmail(createdReport);
};

/**
 *
 * @param code
 * @returns
 */
export const sendReportEmail = async (report: Report): Promise<void> => {
  const dreamUUID = escapeHtml(report.dream.uuid);
  const dreamName = escapeHtml(report.dream.name ?? "-");
  const reportType = escapeHtml(report.type.description ?? "-");
  const reportedBy = escapeHtml(
    report.reportedBy.name ?? report.reportedBy.email ?? report.reportedBy.uuid,
  );
  const reportComments = escapeHtml(report.comments || "-");
  const link = escapeHtml(report.link ?? "");

  const reportUuidLink = `<a href="${
    env.FRONTEND_URL
  }/reports" target="_blank"><b>${escapeHtml(report.uuid)}</b></a>`;
  const dreamLink = `<a href="${env.FRONTEND_URL}/dream/${dreamUUID}" target="_blank"><b>${dreamUUID}</b></a>`;
  const reportLink = link
    ? `<a href="${link}" target="_blank" rel="noopener noreferrer"><b>${link}</b></a>`
    : "-";

  const EMAIL_PREFIX = getEmailPrefix();
  const EMAIL_SUBJECT = `${EMAIL_PREFIX}Dream Video Reported - [Report ${report.uuid}]`;
  const REPORT_BODY = `
    <html>
      <body>
        <p>Hi ops,</p>
        <p>A dream video has been reported, requires your attention. Please review the following details and take appropriate action.</p>
        <p></p>
        <p>
          <b>
            Report Details
          </b>
        </p>
        <ul>
          <li>
            <b>Report UUID:</b>
            ${reportUuidLink}
          </li>
          <li>
            <b>Dream UUID:</b>
            ${dreamLink}
          </li>
          <li>
            <b>Dream name:</b>
            ${dreamName}
          </li>
          <li>
            <b>Reason:</b>
            ${reportType}
          </li>
          <li>
            <b>Reported by:</b>
            ${reportedBy}
          </li>
          <li>
            <b>Comments:</b>
            ${reportComments}
          </li>
          <li>
            <b>Link:</b>
            ${reportLink}
          </li>
        </ul>
      </body>
    </html>
  `;

  await sendEmail({
    toAddresses: [env.OPS_EMAIL],
    subject: EMAIL_SUBJECT,
    bodyHtml: REPORT_BODY,
    fromAddress: env.AWS_SES_EMAIL_IDENTITY,
  });
};
