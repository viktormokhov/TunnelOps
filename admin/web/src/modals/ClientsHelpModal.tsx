/** Справка по вкладке «Клиенты». */

import { t } from "../i18n";
import { Modal } from "../ui/Modal";

type Props = {
  onClose: () => void;
};

export function ClientsHelpModal({ onClose }: Props) {
  const body = t("help.clients_body");
  return (
    <Modal
      id="clients-help-modal"
      title={t("help.clients_title")}
      cardClass="modal-card-wide"
      onClose={onClose}
    >
      {body !== "help.clients_body" ? (
        <div className="clients-help-body" dangerouslySetInnerHTML={{ __html: body }} />
      ) : (
        <div className="clients-help-body">
          <p>{t("common.apply_later")}</p>
        </div>
      )}
    </Modal>
  );
}
